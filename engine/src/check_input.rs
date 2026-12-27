use kkwari_engine::guard::answer;
use std::io::{self, Read, Write};

// Developer checks can submit a length-delimited batch. Bound every
// document independently and preserve its exact bytes (including bad UTF-8).
pub fn run(mode: &str) -> io::Result<()> {
    let mut reader = io::stdin().lock();
    let mut writer = io::stdout().lock();
    if mode == "--batch" {
        loop {
            let mut header = [0u8; 4];
            if reader.read(&mut header[..1])? == 0 {
                return Ok(());
            }
            reader.read_exact(&mut header[1..])?;
            let n = u32::from_be_bytes(header) as usize;
            if n > 524_417 {
                return Err(io::ErrorKind::InvalidData.into());
            }
            let mut packet = vec![0; n];
            reader.read_exact(&mut packet)?;
            let mut parts = packet.splitn(2, |b| *b == b'\n');
            let mode = std::str::from_utf8(parts.next().unwrap_or_default()).unwrap_or_default();
            writer.write_all(&answer(mode, parts.next().unwrap_or_default()))?;
            writer.write_all(b"\n")?;
        }
    }
    let mut data = vec![];
    reader.take(524_289).read_to_end(&mut data)?;
    writer.write_all(&answer(mode, &data))
}
