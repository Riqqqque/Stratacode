//! Aggregate desktop counters only. No process names, storage or network calls.
use serde::Serialize;
use std::{
    collections::HashMap,
    ptr,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::FILETIME,
    System::{
        Performance::*,
        SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
        Threading::GetSystemTimes,
    },
};

#[derive(Clone, Copy, Default, Serialize, Debug)]
pub struct Usage {
    cpu: Option<u8>,
    gpu: Option<u8>,
    ram: Option<u8>,
}

#[derive(Default)]
pub struct Sampler {
    previous: Option<(u64, u64)>,
    gpu: Option<Gpu>,
    last: Option<Instant>,
    reading: Usage,
}

fn ticks(v: FILETIME) -> u64 {
    ((v.dwHighDateTime as u64) << 32) | v.dwLowDateTime as u64
}

fn cpu_times() -> Option<(u64, u64)> {
    let (mut idle, mut kernel, mut user) = Default::default();
    // Kernel time includes idle time.
    (unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) } != 0)
        .then(|| (ticks(idle), ticks(kernel) + ticks(user)))
}

fn busy((a, b): (u64, u64), (c, d): (u64, u64)) -> Option<u8> {
    let elapsed = d.checked_sub(b)?;
    let used = elapsed.checked_sub(c.checked_sub(a)?)?;
    (elapsed > 0).then(|| (100.0 * used as f64 / elapsed as f64).round() as u8)
}

fn ram() -> Option<u8> {
    let mut m = MEMORYSTATUSEX {
        dwLength: size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    (unsafe { GlobalMemoryStatusEx(&mut m) } != 0 && m.dwMemoryLoad <= 100)
        .then_some(m.dwMemoryLoad as u8)
}

impl Sampler {
    pub fn read(&mut self) -> Usage {
        let now = Instant::now();
        let gap = self.last.map(|t| now.duration_since(t));
        if gap.is_some_and(|d| d < Duration::from_millis(750)) {
            return self.reading;
        }
        let reset = gap.is_none_or(|d| d > Duration::from_secs(8));
        if reset {
            self.previous = None;
            self.gpu = None;
        }
        let current = cpu_times();
        let cpu = self
            .previous
            .zip(current)
            .and_then(|(old, new)| busy(old, new));
        self.previous = current;
        if self.gpu.is_none() {
            self.gpu = Gpu::open();
        }
        let gpu = self.gpu.as_mut().and_then(Gpu::sample);
        self.last = Some(now);
        self.reading = Usage {
            cpu,
            gpu,
            ram: ram(),
        };
        self.reading
    }
}

struct Gpu {
    query: PDH_HQUERY,
    counter: PDH_HCOUNTER,
    primed: bool,
}
// PDH handles are process-wide. The owning sampler serializes sampling and close.
unsafe impl Send for Gpu {}
impl Drop for Gpu {
    fn drop(&mut self) {
        unsafe {
            PdhCloseQuery(self.query);
        }
    }
}

impl Gpu {
    fn open() -> Option<Self> {
        let mut query = ptr::null_mut();
        if unsafe { PdhOpenQueryW(ptr::null(), 0, &mut query) } != 0 {
            return None;
        }
        let mut gpu = Self {
            query,
            counter: ptr::null_mut(),
            primed: false,
        };
        let path = windows_sys::w!(r"\GPU Engine(*)\Utilization Percentage");
        (unsafe { PdhAddEnglishCounterW(query, path, 0, &mut gpu.counter) } == 0).then_some(gpu)
    }
    fn sample(&mut self) -> Option<u8> {
        if unsafe { PdhCollectQueryData(self.query) } != 0 {
            self.primed = false;
            return None;
        }
        if !std::mem::replace(&mut self.primed, true) {
            return None;
        }
        let (mut bytes, mut count) = (0, 0);
        // PDH stores typed records followed by their UTF-16 names in the same buffer.
        if unsafe {
            PdhGetFormattedCounterArrayW(
                self.counter,
                PDH_FMT_DOUBLE,
                &mut bytes,
                &mut count,
                ptr::null_mut(),
            )
        } != PDH_MORE_DATA
            || !(1..=8_388_608).contains(&bytes)
        {
            return None;
        }
        let mut buffer = vec![0u64; (bytes as usize).div_ceil(8)];
        let items = buffer.as_mut_ptr().cast::<PDH_FMT_COUNTERVALUE_ITEM_W>();
        if unsafe {
            PdhGetFormattedCounterArrayW(
                self.counter,
                PDH_FMT_DOUBLE,
                &mut bytes,
                &mut count,
                items,
            )
        } != 0
        {
            return None;
        }
        let length = buffer.len() * 8;
        if count as usize > length / size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>() {
            return None;
        }
        let records = unsafe { std::slice::from_raw_parts(items, count as usize) };
        let mut engines = HashMap::new();
        for row in records {
            if !matches!(
                row.FmtValue.CStatus,
                PDH_CSTATUS_VALID_DATA | PDH_CSTATUS_NEW_DATA
            ) {
                continue;
            }
            let value = unsafe { row.FmtValue.Anonymous.doubleValue };
            if !value.is_finite() || value < 0.0 {
                continue;
            }
            let offset = (row.szName as usize).wrapping_sub(buffer.as_ptr() as usize);
            if offset >= length || !offset.is_multiple_of(2) {
                continue;
            }
            let wide = unsafe {
                std::slice::from_raw_parts(row.szName, ((length - offset) / 2).min(1024))
            };
            let Some(end) = wide.iter().position(|&c| c == 0) else {
                continue;
            };
            add_engine(&mut engines, &String::from_utf16_lossy(&wide[..end]), value);
        }
        busiest(engines)
    }
}

fn add_engine(engines: &mut HashMap<String, f64>, name: &str, value: f64) {
    // Aggregate processes on each adapter/physical engine before selecting the busiest.
    if let Some((_, engine)) = name.split_once("_luid_")
        && let Some((key, _)) = engine.split_once("_engtype_")
        && key.contains("_phys_")
        && key.contains("_eng_")
    {
        *engines.entry(key.to_owned()).or_default() += value;
    }
}
fn busiest(engines: HashMap<String, f64>) -> Option<u8> {
    engines
        .into_values()
        .reduce(f64::max)
        .map(|x| x.round().clamp(0.0, 100.0) as u8)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn handles_idle_rollbacks_and_missing_intervals() {
        assert_eq!(busy((11, 20), (41, 120)), Some(70));
        assert_eq!(busy((0, 0), (0, 0)), None);
        assert_eq!(busy((5, 6), (2, 9)), None);
        assert_eq!(busy((0, 0), (20, 10)), None);
    }
    #[test]
    fn combines_only_the_same_engine() {
        let mut all = HashMap::new();
        assert_eq!(busiest(all.clone()), None);
        for (pid, adapter, engine, v) in [
            (1, 0, 2, 30.),
            (2, 0, 2, 35.),
            (3, 1, 2, 50.),
            (4, 0, 1, 42.),
        ] {
            add_engine(
                &mut all,
                &format!("pid_{pid}_luid_0x0_0x{adapter}_phys_0_eng_{engine}_engtype_3D"),
                v,
            );
        }
        assert_eq!(busiest(all.clone()), Some(65));
        all.insert("full".into(), 103.);
        assert_eq!(busiest(all), Some(100));
    }
    #[test]
    fn windows_counters() {
        let mut s = Sampler::default();
        let first = s.read();
        assert!(first.ram.is_some() && first.cpu.is_none() && first.gpu.is_none());
        std::thread::sleep(Duration::from_millis(1050));
        let next = s.read();
        println!("{next:?}");
        assert!(next.cpu.is_some() && next.ram.is_some());
        assert!(next.gpu.is_none_or(|v| v <= 100));
    }
}
