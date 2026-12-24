//! Only direct user instructions may increase the worker count.
use anyhow::{Result, bail, ensure};
use std::sync::{Condvar, Mutex};
use std::time::Duration;

static ACTIVE: Mutex<usize> = Mutex::new(0);
static READY: Condvar = Condvar::new();
pub struct Permit;
impl Drop for Permit {
    fn drop(&mut self) {
        let mut active = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
        *active -= 1;
        READY.notify_one();
    }
}
pub fn permit(cancel: &dyn Fn() -> bool) -> Result<Permit, String> {
    let mut active = ACTIVE.lock().map_err(|_| "Worker pool unavailable.")?;
    while *active >= 12 {
        if cancel() {
            return Err("Cancelled while waiting for a worker.".into());
        }
        active = READY
            .wait_timeout(active, Duration::from_millis(150))
            .map_err(|_| "Worker pool unavailable.")?
            .0;
    }
    *active += 1;
    Ok(Permit)
}

fn number(s: &str) -> Option<usize> {
    [
        "zero",
        "one",
        "two",
        "three",
        "four",
        "five",
        "six",
        "seven",
        "eight",
        "nine",
        "ten",
        "eleven",
        "twelve",
        "thirteen",
        "fourteen",
        "fifteen",
        "sixteen",
        "seventeen",
        "eighteen",
        "nineteen",
        "twenty",
    ]
    .iter()
    .position(|&n| n == s)
    .or_else(|| {
        (!s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
            .then(|| s.parse().unwrap_or(usize::MAX))
    })
}

fn directive(line: &str) -> Option<(usize, usize)> {
    let mut tokens = line
        .split_whitespace()
        .map(|s| s.trim_matches(|c: char| matches!(c, ',' | ':' | '.' | '!' | '?' | '*')));
    let mut word = tokens.next()?;
    while matches!(
        word,
        "please"
            | "can"
            | "could"
            | "would"
            | "you"
            | "and"
            | "also"
            | "then"
            | "now"
            | "i"
            | "want"
            | "need"
            | "to"
            | "let's"
            | "just"
            | "make"
            | "sure"
            | "that"
    ) {
        word = tokens.next()?;
    }
    if line.starts_with("i have ") {
        return None;
    }
    let action = matches!(
        word,
        "use"
            | "run"
            | "spawn"
            | "deploy"
            | "assign"
            | "launch"
            | "start"
            | "delegate"
            | "with"
            | "have"
            | "get"
            | "using"
            | "bring"
            | "ask"
            | "utilize"
            | "hire"
            | "spin"
            | "create"
    );
    if action {
        word = tokens.next()?;
        while matches!(
            word,
            "exactly" | "a" | "team" | "of" | "up" | "to" | "in" | "all" | "me"
        ) {
            if word == "up" && tokens.clone().next() == Some("to") {
                return None;
            }
            word = tokens.next()?;
        }
    }
    let n = number(word)?;
    let mut kind = tokens.next()?;
    while matches!(
        kind,
        "parallel"
            | "concurrent"
            | "separate"
            | "independent"
            | "coding"
            | "sub"
            | "different"
            | "ai"
            | "more"
    ) {
        kind = tokens.next()?;
    }
    matches!(
        kind,
        "agents"
            | "agent"
            | "workers"
            | "worker"
            | "subagents"
            | "subagent"
            | "sub-agents"
            | "sub-agent"
    )
    .then(|| (n, tokens.count()))
    .filter(|(_, remaining)| action || *remaining == 0)
}

pub fn requested(text: &str) -> Result<Option<usize>> {
    let mut count = None;
    let mut code = false;
    for line in text.lines() {
        let line = line.trim_start();
        if line.starts_with("\x60\x60\x60") {
            code = !code;
            continue;
        }
        if code || line.starts_with(['>', '"', '\x60']) {
            continue;
        }
        let lower = line.to_ascii_lowercase();
        for phrase in lower
            .split([',', ';', '!', '?'])
            .flat_map(|x| x.split(". "))
            .flat_map(|x| x.split(" and "))
        {
            if let Some((n, _)) = directive(phrase.trim_start_matches("- ")) {
                ensure!((1..=12).contains(&n), "Choose between 1 and 12 workers.");
                if count.is_some_and(|old| old != n) {
                    bail!("Conflicting worker counts. Choose one count from 1 to 12.");
                }
                count = Some(n);
            }
        }
        for phrase in [" with ", " using "] {
            if let Some((_, rest)) = lower.rsplit_once(phrase)
                && let Some((n, 0)) = directive(rest)
                && !lower.contains("not ")
                && !lower.contains("don't ")
                && !lower.contains('\x60')
            {
                ensure!((1..=12).contains(&n), "Choose between 1 and 12 workers.");
                if count.is_some_and(|old| old != n) {
                    bail!("Conflicting worker counts. Choose one count from 1 to 12.");
                }
                count = Some(n);
            }
        }
    }
    Ok(count)
}

pub fn requirements(text: &str) -> impl Iterator<Item = &str> {
    text.lines()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !matches!(directive(&s.to_ascii_lowercase()), Some((_, 0))))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn direct_worker_counts_only() {
        for (s, n) in [
            ("Please use exactly three sub-agents to test it", 3),
            ("Use 12 agents.", 12),
            ("Fix this with 4 workers", 4),
            ("use a team of two agents", 2),
            ("spin up 5 agents", 5),
            ("Can you use six workers?", 6),
        ] {
            assert_eq!(requested(s).unwrap(), Some(n), "{s}");
        }
        for s in [
            "don't use 3 agents",
            "use up to 6 agents",
            "Explain how to use 3 agents",
            "version 2.3 agents",
            "I have 8 workers",
            "3 agents are already running",
            "Run tests\n\x60\x60\x60\nuse 8 agents\n\x60\x60\x60",
            "quoted \x60use 3 agents\x60",
        ] {
            assert_eq!(requested(s).unwrap(), None, "{s}");
        }
        for s in [
            "Use 13 agents",
            "Use 2 workers, use 4 agents",
            "use 0 workers",
        ] {
            assert!(requested(s).is_err());
        }
        assert_eq!(
            requirements("Use 5 agents\nFix parser").collect::<Vec<_>>(),
            ["Fix parser"]
        );
    }
}
