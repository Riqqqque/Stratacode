//! Only chat-owned uploads and images in the selected project's preview folders.
use super::*;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::io::Read;

const LIMIT: usize = 12 * 1024 * 1024;
const DIRS: [&str; 5] = ["docs", "assets", "images", "screenshots", "icons"];

pub(super) fn decode(photos: Vec<String>) -> Result<Vec<Vec<u8>>> {
    ensure!(
        photos.len() <= 4 && photos.iter().map(String::len).sum::<usize>() <= LIMIT * 4 / 3 + 12,
        "Attach up to four images, 12 MiB total."
    );
    let mut total = 0;
    photos
        .into_iter()
        .map(|s| {
            let bytes = STANDARD.decode(s)?;
            total += bytes.len();
            ensure!(total <= LIMIT, "Attachments exceed 12 MiB.");
            let mut decoder = png::Decoder::new(std::io::Cursor::new(&bytes));
            let info = decoder.read_header_info()?;
            ensure!(
                info.width <= 2048 && info.height <= 2048 && info.bit_depth == png::BitDepth::Eight,
                "Unsupported photo size or depth."
            );
            let mut reader = decoder.read_info()?;
            let mut frame = vec![
                0;
                reader
                    .output_buffer_size()
                    .ok_or_else(|| anyhow!("Invalid photo size."))?
            ];
            reader.next_frame(&mut frame)?;
            Ok(bytes)
        })
        .collect()
}

fn preview_name(name: &str) -> bool {
    let Some((folder, file)) = name.split_once('/') else {
        return false;
    };
    DIRS.contains(&folder)
        && !file.contains('/')
        && !file.starts_with('.')
        && [".png", ".jpg", ".jpeg", ".webp"]
            .iter()
            .any(|ext| file.to_ascii_lowercase().ends_with(ext))
}

pub(super) fn previews(project: &Path) -> Vec<String> {
    let mut names = Vec::new();
    for dir in DIRS {
        let Ok(folder) = workspace::checked_path(project, dir) else {
            continue;
        };
        let Ok(files) = fs::read_dir(folder) else {
            continue;
        };
        for file in files.take(100).flatten() {
            let name = format!("{dir}/{}", file.file_name().to_string_lossy());
            if name.len() <= 120
                && preview_name(&name)
                && workspace::checked_path(project, &name).is_ok()
                && file.file_type().is_ok_and(|t| t.is_file())
            {
                names.push(name);
                if names.len() == 20 {
                    return names;
                }
            }
        }
    }
    names
}

impl Store {
    pub fn photo(&self, id: i64, source: &str) -> Result<String> {
        let bytes = if let Some(key) = source.strip_prefix("photo:") {
            let key = key.parse::<i64>()?;
            self.with(|c| Ok(c.query_row("SELECT p.image FROM photos p JOIN messages m ON p.message=m.id WHERE p.id=? AND m.chat=?",params![key,id],|row|row.get::<_,Vec<u8>>(0))?))?
        } else {
            ensure!(preview_name(source), "Not a project preview.");
            let path: String = self.with(|c| {
                Ok(c.query_row(
                    "SELECT s.path FROM chats h JOIN spaces s ON h.space=s.id WHERE h.id=?",
                    [id],
                    |r| r.get(0),
                )?)
            })?;
            ensure!(external(workspace::root(&path))? == path, "Project moved.");
            let file = external(workspace::checked_path(Path::new(&path), source))?;
            let mut bytes = Vec::new();
            ensure!(file.is_file(), "Image not found.");
            fs::File::open(file)?
                .take((LIMIT + 1) as u64)
                .read_to_end(&mut bytes)?;
            bytes
        };
        ensure!(bytes.len() <= LIMIT, "Image too large.");
        let kind = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            "png"
        } else if bytes.starts_with(&[255, 216, 255]) {
            "jpeg"
        } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
            "webp"
        } else {
            return Err(anyhow!("Unsupported image."));
        };
        Ok(format!(
            "data:image/{kind};base64,{}",
            STANDARD.encode(bytes)
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validate_attachment_format_count_and_path() -> Result<()> {
        let mut data = vec![];
        {
            let enc = png::Encoder::new(&mut data, 1, 1);
            enc.write_header()?.write_image_data(&[42])?;
        }
        let valid = STANDARD.encode(&data);
        assert_eq!(decode(vec![valid.clone()])?, vec![data]);
        assert!(decode(vec![valid; 5]).is_err());
        assert!(decode(vec![STANDARD.encode(b"not an image")]).is_err());
        assert!(preview_name("docs/sample.png"));
        for path in [
            "docs/../secret.png",
            "https://test/foo.png",
            "assets/foo.svg",
            "icons/.private.png",
            "../folder.jpg",
        ] {
            assert!(!preview_name(path));
        }
        Ok(())
    }
}
