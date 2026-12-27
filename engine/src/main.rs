//! Local IPC. Stdin and stdout carry one compact JSON event per line.
//! Each host slot owns independent Rust state, released by a close event.
mod check_input;
use kkwari_engine::{Engine, MAX_FRAME, describe};
use std::collections::HashMap;
use std::io::{self, BufRead, Write};

fn main() -> io::Result<()> {
    let mut args = std::env::args().skip(1);
    let mode = args.next();
    if mode.as_deref() == Some("--guard") {
        return check_input::run(&args.next().unwrap_or_default());
    }
    if mode.as_deref() == Some("--describe") {
        println!("{}", describe());
        return Ok(());
    }
    let mut engines = HashMap::<u32, Engine>::new();
    let mut out = io::stdout().lock();
    for line in io::stdin().lock().split(b'\n') {
        let line = line?;
        // A codec request is stateless. Keep it on the existing process
        // rather than spawning a validator for every network response.
        if let Some(codec) = line.strip_prefix(b"!") {
            let mut packet = codec.splitn(2, |c| *c == b'\t');
            let mode = std::str::from_utf8(packet.next().unwrap_or_default()).unwrap_or_default();
            let text = serde_json::from_slice::<String>(packet.next().unwrap_or_default())
                .unwrap_or_default();
            let answer = kkwari_engine::guard::answer(mode, text.as_bytes());
            out.write_all(&answer)?;
            out.write_all(b"\n")?;
            out.flush()?;
            continue;
        }
        let Some((slot, bytes)) = unpack(&line) else {
            writeln!(out, "{{\"error\":\"INVALID_INPUT\"}}")?;
            continue;
        };
        if engines.len() >= 1024 && !engines.contains_key(&slot) {
            writeln!(out, "{{\"error\":\"BUSY\"}}")?;
            continue;
        }
        let engine = engines.entry(slot).or_default();
        let answer = engine.exchange(bytes);
        if !engine.is_open() {
            engines.remove(&slot);
        }
        out.write_all(&answer)?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
    Ok(())
}

fn unpack(line: &[u8]) -> Option<(u32, &[u8])> {
    if line.len() > MAX_FRAME + 12 {
        return None;
    }
    // A bare event also works for shell tests with a single subscription.
    if line.starts_with(b"{") {
        return Some((0, line));
    }
    let tab = line.iter().position(|b| *b == b'\t')?;
    let slot = std::str::from_utf8(&line[..tab]).ok()?.parse().ok()?;
    Some((slot, &line[tab + 1..]))
}
