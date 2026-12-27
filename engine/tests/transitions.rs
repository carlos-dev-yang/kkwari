//! Exercise the Rust session boundary directly, including requests a screen
//! never sends. The repository build compiles the booking example.
use kkwari_engine::{ACTIVE, Engine, Event, Frame, Phase, Rejection};
use serde_json::{Value, json};

fn apply(engine: &mut Engine, event: Value) -> Result<Frame, Rejection> {
    let event = serde_json::from_value(event).unwrap();
    engine.step(event).map(Option::unwrap)
}

fn open(generation: &str) -> Value {
    json!({"type":"open","scope":"public","generation":generation,"profile":ACTIVE})
}

fn act(frame: &Frame, action: &str, input: Value) -> Value {
    json!({"type":"dispatch","stamp":frame.view.stamp,"action":action,"input":input})
}

#[test]
fn invalid_versions_and_foreign_fields_fail_closed() {
    let mut engine = Engine::default();
    let mut unsupported = open("one");
    unsupported["profile"]["protocol"] = json!(2);
    assert_eq!(
        apply(&mut engine, unsupported).unwrap_err(),
        Rejection::Incompatible
    );
    assert!(!engine.is_open());
    for key in ["protocol", "schema", "api", "state"] {
        let mut hello = open("one");
        hello["profile"][key] = json!(19);
        assert_eq!(
            apply(&mut engine, hello).unwrap_err(),
            Rejection::Incompatible
        );
        assert!(!engine.is_open());
    }
    let initial = apply(&mut engine, open("one")).unwrap();
    let mut cmd = act(&initial, "seats.review", json!({"quantity":2}));
    let mut fake = cmd.clone();
    fake["scope"] = json!("review");
    assert!(serde_json::from_value::<Event>(fake).is_err());
    cmd["stamp"]["contract"] = json!("unknown");
    assert_eq!(
        apply(&mut engine, cmd).unwrap_err(),
        Rejection::Incompatible
    );
    assert_eq!(engine.view().unwrap().stamp, initial.view.stamp);
}

#[test]
fn only_the_current_reviewed_quantity_can_be_confirmed() {
    let mut engine = Engine::default();
    let initial = apply(&mut engine, open("one")).unwrap();
    let first = apply(
        &mut engine,
        act(&initial, "seats.review", json!({"quantity":1})),
    )
    .unwrap();
    let second = apply(
        &mut engine,
        act(&first, "seats.review", json!({"quantity":2})),
    )
    .unwrap();
    let stale = act(&first, "seats.confirm", json!({}));
    assert_eq!(apply(&mut engine, stale).unwrap_err(), Rejection::StaleView);
    let forged = act(&second, "seats.confirm", json!({"quantity":1}));
    assert_eq!(
        apply(&mut engine, forged).unwrap_err(),
        Rejection::InvalidInput
    );
    assert_eq!(engine.view().unwrap().stamp, second.view.stamp);
    let confirmation = act(&second, "seats.confirm", json!({}));
    let result = apply(&mut engine, confirmation.clone()).unwrap();
    assert_eq!(result.view.data["seatCount"], 2);
    assert_eq!(result.view.data["confirmed"], true);
    assert!(result.effect.is_none());
    assert_eq!(
        apply(&mut engine, confirmation).unwrap_err(),
        Rejection::StaleView
    );
}

#[test]
fn close_drops_state_and_invalidates_an_equal_revision() {
    let mut engine = Engine::default();
    let initial = apply(&mut engine, open("one")).unwrap();
    let old = act(&initial, "seats.review", json!({"quantity":2}));
    apply(&mut engine, old.clone()).unwrap();
    assert!(engine.step(Event::Close).unwrap().is_none());
    assert!(engine.view().is_none());
    assert_eq!(
        apply(&mut engine, old.clone()).unwrap_err(),
        Rejection::NotOpen
    );
    let new = apply(&mut engine, open("two")).unwrap();
    assert_eq!(new.view.phase, Phase::Blank);
    assert!(new.view.data.get("seatCount").is_none());
    assert_eq!(new.view.stamp.revision, initial.view.stamp.revision);
    assert_eq!(apply(&mut engine, old).unwrap_err(), Rejection::StaleView);
}
