//! A synchronous UTF-8 mailbox. One instance per workflow. The host
//! borrows the memory only between calls and never owns a Rust allocation.
//! No imported host functions, manual free, raw pointer reads or globals
//! shared between workers.
#[cfg(not(feature = "lab"))]
use crate::{Engine, MAX_FRAME};
#[cfg(feature = "lab")]
const MAX_FRAME: usize = 524288 + 128;
use std::cell::RefCell;

#[derive(Default)]
struct Mailbox {
    bytes: Vec<u8>,
    #[cfg(not(feature = "lab"))]
    engine: Engine,
}

thread_local! { static MAIL: RefCell<Mailbox> = RefCell::default(); }

#[unsafe(no_mangle)]
pub extern "C" fn reserve(len: usize) -> *mut u8 {
    if len == 0 || len > MAX_FRAME {
        return std::ptr::null_mut();
    }
    MAIL.with_borrow_mut(|m| {
        m.bytes.resize(len, 0);
        m.bytes.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn exchange() -> *const u8 {
    MAIL.with_borrow_mut(|m| {
        #[cfg(not(feature = "lab"))]
        {
            m.bytes = m.engine.exchange(&m.bytes);
        }
        #[cfg(feature = "lab")]
        {
            let mut input = m.bytes.splitn(2, |b| *b == b'\n');
            let mode = std::str::from_utf8(input.next().unwrap_or_default()).unwrap_or_default();
            m.bytes = crate::guard::answer(mode, input.next().unwrap_or_default());
        }
        m.bytes.as_ptr()
    })
}

#[cfg(not(feature = "lab"))]
#[unsafe(no_mangle)]
pub extern "C" fn decode() -> *const u8 {
    MAIL.with_borrow_mut(|m| {
        let mut parts = m.bytes.splitn(2, |b| *b == b'\n');
        let mode = std::str::from_utf8(parts.next().unwrap_or_default()).unwrap_or_default();
        let result = crate::strict::parse(parts.next().unwrap_or_default())
            .and_then(|v| crate::boundary::decode(mode, v));
        m.bytes = match result {
            Ok(value) => serde_json::to_vec(&serde_json::json!({"value":value})),
            Err(error) => serde_json::to_vec(&serde_json::json!({"error":error})),
        }
        .expect("valid response");
        m.bytes.as_ptr()
    })
}

#[cfg(not(feature = "lab"))]
#[unsafe(no_mangle)]
pub extern "C" fn query() -> *const u8 {
    MAIL.with_borrow_mut(|m| {
        let result = m
            .engine
            .query(&m.bytes)
            .unwrap_or_else(|error| serde_json::json!({"error":error}));
        m.bytes = serde_json::to_vec(&result).expect("query result");
        m.bytes.as_ptr()
    })
}

// Plan an authorized read on a disposable copy. Neither the busy phase nor
// the ticket escapes. The caller must dispatch again and compare the actual
// request before applying any observation to the live workflow.
#[cfg(not(feature = "lab"))]
impl Mailbox {
    fn planned_read(&self) -> Option<crate::Effect> {
        // Wire rejects externally tagged objects for unit variants too.
        use crate::codec::Wire;
        let action = crate::Action::read(crate::strict::parse(&self.bytes).ok()?)?;
        if action.rule().access != crate::Access::Read {
            return None;
        }
        let mut scratch = self.engine.0.as_ref()?.clone();
        scratch.binding.as_ref()?;
        scratch.dispatch(action, serde_json::json!({})).ok()?;
        let effect = scratch.pending?;
        (effect.action == action && effect.after_ms == 0 && effect.input.is_object())
            .then_some(effect)
    }
}

// Legacy transports can only prepare reads whose request is empty.
#[cfg(not(feature = "lab"))]
#[unsafe(no_mangle)]
pub extern "C" fn plan_read() -> *const u8 {
    MAIL.with_borrow_mut(|m| {
        let plan = m
            .planned_read()
            .filter(|e| e.input.as_object().is_some_and(|map| map.is_empty()))
            .map(|e| e.action);
        m.bytes = serde_json::to_vec(&plan).expect("action or null");
        m.bytes.as_ptr()
    })
}

// An empty command can issue a request derived from Rust state, e.g. the
// currently selected chart interval. Expose only that request to the host.
#[cfg(not(feature = "lab"))]
#[unsafe(no_mangle)]
pub extern "C" fn plan_effect() -> *const u8 {
    #[derive(serde::Serialize)]
    struct Read {
        action: crate::Action,
        input: serde_json::Value,
    }
    MAIL.with_borrow_mut(|m| {
        let plan = m.planned_read().map(|e| Read {
            action: e.action,
            input: e.input,
        });
        m.bytes = serde_json::to_vec(&plan).expect("read or null");
        m.bytes.as_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn length() -> usize {
    MAIL.with_borrow(|m| m.bytes.len())
}
