//! Identifiers shared by the catalogue compiler and the running engine.
use serde::{Deserialize, Serialize};

pub(crate) const VIEW: &str = "kkwari.view/1";
pub(crate) const STREAM: &str = "kkwari.stream/1";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Profile {
    pub protocol: u16,
    pub schema: u16,
    pub api: u16,
    pub state: u16,
    pub writes: bool,
}

pub const ACTIVE: Profile = Profile {
    protocol: 1,
    schema: 1,
    api: 1,
    state: 1,
    writes: true,
};
pub const READ_ONLY: Profile = Profile {
    writes: false,
    ..ACTIVE
};
pub const ACTIVE_ID: &str = "kkwari/1.1.1.1/rw";
pub const READ_ONLY_ID: &str = "kkwari/1.1.1.1/r";
