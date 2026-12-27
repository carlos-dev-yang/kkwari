//! A bound, one-shot read has no published frames. Rebuild its deterministic
//! plan when the host returns the observation. Only authority is borrowed;
//! the live workflow, ticket and command receipt are never copied or changed.
use super::*;
use crate::codec::Wire;
use serde_json::json;

impl Engine {
    pub(crate) fn query(&self, bytes: &[u8]) -> Result<Value, Rejection> {
        let invalid = Rejection::InvalidInput;
        let Value::Object(mut call) = strict::parse(bytes).map_err(|_| invalid)? else {
            return Err(invalid);
        };
        let action = call
            .remove("action")
            .and_then(Action::read)
            .ok_or(invalid)?;
        let input = call.remove("input").ok_or(invalid)?;
        let response = call.remove("response");
        if !call.is_empty() {
            return Err(invalid);
        }

        let live = self.0.as_ref().ok_or(Rejection::NotOpen)?;
        let rule = action.rule();
        let root = rule.query.ok_or(Rejection::NotAllowed)?;
        if live.binding.is_none()
            || live.code == Some(Problem::Forbidden)
            || rule.access != Access::Read
            || rule.phases != [Phase::Blank]
        {
            return Err(Rejection::NotAllowed);
        }
        let mut scratch = Session::start(
            live.binding.clone(),
            live.scope,
            live.profile,
            live.stamp.generation.clone(),
        )?;
        // dispatch checks the original binding's module, scope and grant.
        scratch.dispatch(action, input)?;
        let plan = scratch
            .pending
            .as_ref()
            .filter(|e| e.action == action && e.after_ms == 0)
            .ok_or(Rejection::InvalidEffect)?;
        let Some(reply) = response else {
            return Ok(json!({"value":plan}));
        };
        scratch.settle(plan.ticket, reply)?;
        let frame = scratch.project(Some(root))?;
        if frame.effect.is_some() || !frame.view.actions.is_empty() {
            return Err(Rejection::InvalidEffect);
        }
        if let Some(code) = frame.view.code {
            return Ok(json!({"error":code}));
        }
        // Return the granted row only. No offers or service-only fields.
        let Some([row]) = frame.view.data["rows"].as_array().map(Vec::as_slice) else {
            return Err(Rejection::InvalidOutput);
        };
        Ok(json!({"value":row}))
    }
}
