use quick_xml::events::Event;
use quick_xml::Reader;
use std::fs::File;
use std::io::Read;
use std::path::Path;

pub const MAX_FILE_BYTES: u64 = 10 * 1024 * 1024;
const MAX_TEXT_CHARS: usize = 100_000;

pub fn extract_text(path: &Path) -> Result<Option<String>, String> {
    let metadata = path.metadata().map_err(|e| e.to_string())?;
    if metadata.len() > MAX_FILE_BYTES {
        return Err("文件超过 10MB 安全上限".into());
    }
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let text = match extension.as_str() {
        "txt" | "md" | "csv" | "ics" | "eml" => {
            let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
            String::from_utf8_lossy(&bytes).into_owned()
        }
        "docx" => extract_docx(path)?,
        "pdf" => pdf_extract::extract_text(path).map_err(|e| e.to_string())?,
        _ => return Ok(None),
    };
    Ok(Some(limit_text(text)))
}

fn extract_docx(path: &Path) -> Result<String, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    let mut document = archive
        .by_name("word/document.xml")
        .map_err(|e| format!("DOCX 缺少正文: {e}"))?;
    let mut xml = String::new();
    document
        .read_to_string(&mut xml)
        .map_err(|e| e.to_string())?;

    let mut reader = Reader::from_str(&xml);
    let mut output = String::new();
    loop {
        match reader.read_event() {
            Ok(Event::Text(text)) => {
                output.push_str(&text.decode().map_err(|e| e.to_string())?);
            }
            Ok(Event::End(tag)) if tag.name().as_ref() == b"w:p" => output.push('\n'),
            Ok(Event::Eof) => break,
            Err(error) => return Err(error.to_string()),
            _ => {}
        }
    }
    Ok(output)
}

fn limit_text(text: String) -> String {
    text.replace('\0', "")
        .chars()
        .take(MAX_TEXT_CHARS)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{extract_text, MAX_TEXT_CHARS};
    use std::io::Write;

    #[test]
    fn reads_and_limits_plain_text() {
        let path =
            std::env::temp_dir().join(format!("copernicus-parser-{}.txt", uuid::Uuid::new_v4()));
        let mut file = std::fs::File::create(&path).unwrap();
        file.write_all("项目承诺".repeat(MAX_TEXT_CHARS).as_bytes())
            .unwrap();
        drop(file);
        let text = extract_text(&path).unwrap().unwrap();
        assert_eq!(text.chars().count(), MAX_TEXT_CHARS);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn reads_docx_body_text() {
        let path =
            std::env::temp_dir().join(format!("copernicus-parser-{}.docx", uuid::Uuid::new_v4()));
        let file = std::fs::File::create(&path).unwrap();
        let mut archive = zip::ZipWriter::new(file);
        archive
            .start_file(
                "word/document.xml",
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
        archive.write_all(br#"<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Alpha project</w:t></w:r></w:p><w:p><w:r><w:t>Second line</w:t></w:r></w:p></w:body></w:document>"#).unwrap();
        archive.finish().unwrap();
        let text = extract_text(&path).unwrap().unwrap();
        assert!(text.contains("Alpha project"));
        assert!(text.contains("Second line"));
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn reads_calendar_and_email_connector_files() {
        for (extension, content, expected) in [
            (
                "ics",
                "BEGIN:VEVENT\nSUMMARY:客户复盘\nDTSTART:20261216T020000Z\nEND:VEVENT",
                "客户复盘",
            ),
            (
                "eml",
                "From: client@example.com\nSubject: 确认交付时间\n\n请在周五前提交。",
                "周五前提交",
            ),
        ] {
            let path = std::env::temp_dir().join(format!(
                "copernicus-connector-{}.{}",
                uuid::Uuid::new_v4(),
                extension
            ));
            std::fs::write(&path, content).unwrap();
            let text = extract_text(&path).unwrap().unwrap();
            assert!(text.contains(expected));
            let _ = std::fs::remove_file(path);
        }
    }

    #[test]
    fn reads_real_pdf_when_fixture_is_provided() {
        let Some(path) = std::env::var_os("COPERNICUS_TEST_PDF") else {
            return;
        };
        let text = extract_text(std::path::Path::new(&path)).unwrap().unwrap();
        assert!(text.chars().count() > 100);
    }
}
