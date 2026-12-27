use kkwari_engine::{ACTIVE, Engine, Event, Frame, Phase, Rejection};
use serde_json::{Value, json};

fn apply(engine: &mut Engine, event: Value) -> Result<Frame, Rejection> {
    let event = serde_json::from_value(event).unwrap();
    engine.step(event).map(Option::unwrap)
}

fn start() -> (Engine, Frame) {
    let mut engine = Engine::default();
    let frame = apply(
        &mut engine,
        json!({
            "type":"open","scope":"review","generation":"one","profile":ACTIVE
        }),
    )
    .unwrap();
    (engine, frame)
}

fn act(frame: &Frame, action: &str, input: Value) -> Value {
    json!({"type":"dispatch","stamp":frame.view.stamp,"action":action,"input":input})
}
fn reply(frame: &Frame, data: Value) -> Value {
    json!({"type":"settle","stamp":frame.view.stamp,"ticket":frame.effect.as_ref().unwrap().ticket,
        "response":{"kind":"fact","api":1,"data":data}})
}
fn ready() -> Value {
    json!({"workshop":{
        "workshopId":"ws-7","title":"workshop","startsAt":"2027-03-20T14:00:00+09:00",
        "endsAt":"2027-03-20T16:00:00+09:00","venue":"Seoul","resourceVersion":41,"remainingSeats":1
    },"draftId":"o1","checkedAt":10000})
}
fn proposed() -> Value {
    let mut data = ready();
    data.as_object_mut().unwrap().remove("draftId");
    data["operation"] = json!({"workshopId":"ws-7","operationId":"o1","quantity":1,
        "outcome":"proposed","resourceVersion":41,"expiresAt":20000,"proposalId":"p1"});
    data
}

fn pending() -> (Engine, Frame) {
    let (mut engine, frame) = start();
    let read = apply(
        &mut engine,
        act(
            &frame,
            "reservation.prepare",
            json!({"workshopId":"ws-7","quantity":1}),
        ),
    )
    .unwrap();
    assert_eq!(read.view.phase, Phase::Loading);
    let write = apply(&mut engine, reply(&read, ready())).unwrap();
    assert_eq!(write.view.phase, Phase::Preparing);
    let pending = apply(&mut engine, reply(&write, proposed())).unwrap();
    assert_eq!(pending.view.phase, Phase::AwaitingConfirmation);
    (engine, pending)
}

#[test]
fn old_action_or_reply_cannot_replace_the_current_view() {
    let (mut engine, initial) = start();
    let cmd = act(&initial, "workshop.read", json!({"workshopId":"ws-7"}));
    let frame = apply(&mut engine, cmd.clone()).unwrap();
    let response = reply(&frame, ready());
    for (field, value, code) in [
        ("ticket", json!(333), Rejection::StaleReply),
        (
            "stamp",
            json!({"generation":"two","revision":frame.view.stamp.revision,"contract":frame.view.stamp.contract}),
            Rejection::StaleView,
        ),
    ] {
        let mut fake = response.clone();
        fake[field] = value;
        assert_eq!(apply(&mut engine, fake).unwrap_err(), code);
    }
    assert_eq!(apply(&mut engine, cmd).unwrap_err(), Rejection::StaleView);
    let new = apply(&mut engine, reply(&frame, ready())).unwrap();
    assert_eq!(
        apply(&mut engine, response).unwrap_err(),
        Rejection::StaleView
    );
    assert_eq!(new.view.phase, Phase::Ready);
    assert_eq!(engine.view().unwrap().stamp, new.view.stamp);
}

#[test]
fn approval_carries_only_the_reviewed_terms() {
    let (mut engine, pending) = pending();
    for bad in [
        json!({"approved":true}),
        json!({"proposalId":"p2"}),
        json!({"quantity":2}),
        json!(null),
    ] {
        assert_eq!(
            apply(&mut engine, act(&pending, "reservation.confirm", bad)).unwrap_err(),
            Rejection::InvalidInput
        );
    }
    let cmd = act(&pending, "reservation.confirm", json!({}));
    let next = apply(&mut engine, cmd.clone()).unwrap();
    assert_eq!(
        next.effect.as_ref().unwrap().input,
        json!({"workshopId":"ws-7","operationId":"o1","proposalId":"p1","resourceVersion":41})
    );
    assert!(next.view.actions.is_empty());
    assert_eq!(apply(&mut engine, cmd).unwrap_err(), Rejection::StaleView);
    assert_eq!(
        apply(&mut engine, act(&next, "reservation.decline", json!({}))).unwrap_err(),
        Rejection::Busy
    );
}

#[test]
fn malformed_or_misattributed_success_is_never_accepted() {
    let (mut engine, pending) = pending();
    let write = apply(&mut engine, act(&pending, "reservation.confirm", json!({}))).unwrap();
    for (path, bad) in [
        ("/operation/operationId", json!("other")),
        ("/operation/workshopId", json!("other")),
        ("/operation/quantity", json!(2)),
        ("/operation/outcome", json!("unknown")),
        ("/workshop/resourceVersion", json!(40)),
        ("/operation/resourceVersion", json!(42)),
        ("/operation/expiresAt", json!(9000)),
        ("/workshop/remainingSeats", json!(-1)),
    ] {
        let mut data = proposed();
        data["operation"]["outcome"] = json!("booked");
        data["workshop"]["remainingSeats"] = json!(0);
        data["workshop"]["resourceVersion"] = json!(42);
        *data.pointer_mut(path).unwrap() = bad;
        let next = apply(&mut engine.clone(), reply(&write, data)).unwrap();
        assert_eq!(next.view.phase, Phase::OutcomeUnknown, "{path}");
        assert_eq!(
            next.effect.unwrap().action,
            kkwari_engine::Action::BookingStatus
        );
    }
}

#[test]
fn pending_does_not_prove_a_missing_write_failed() {
    let (mut engine, pending) = pending();
    let submit = apply(&mut engine, act(&pending, "reservation.confirm", json!({}))).unwrap();
    let mut event = reply(&submit, proposed());
    event["response"] = json!({"kind":"failure","code":"TRANSPORT"});
    let first = apply(&mut engine, event).unwrap();
    assert_eq!(first.effect.as_ref().unwrap().after_ms, 250);
    let second = apply(&mut engine, reply(&first, proposed())).unwrap();
    assert_eq!(second.effect.as_ref().unwrap().after_ms, 750);
    let waiting = apply(&mut engine, reply(&second, proposed())).unwrap();
    assert!(waiting.effect.is_none());
    assert_eq!(waiting.view.phase, Phase::OutcomeUnknown);
    assert_eq!(waiting.view.actions, [kkwari_engine::Action::BookingStatus]);
    let status = apply(
        &mut engine,
        act(&waiting, "reservation.status", json!({"workshopId":"ws-7"})),
    )
    .unwrap();
    let mut success = proposed();
    success["operation"]["outcome"] = json!("booked");
    success["workshop"]["resourceVersion"] = json!(42);
    success["workshop"]["remainingSeats"] = json!(0);
    let done = apply(&mut engine, reply(&status, success)).unwrap();
    assert_eq!(done.view.phase, Phase::Confirmed);
}

#[test]
fn invalid_versions_and_foreign_fields_fail_closed() {
    let (mut engine, initial) = start();
    for key in ["protocol", "schema", "api", "state"] {
        let mut profile = json!(ACTIVE);
        profile[key] = json!(19);
        let hello = json!({"type":"open","generation":"one","scope":"review","profile":profile});
        assert_eq!(
            apply(&mut Engine::default(), hello).unwrap_err(),
            Rejection::Incompatible
        );
    }
    let mut cmd = act(&initial, "workshop.read", json!({"workshopId":"ws-7"}));
    cmd["stamp"]["contract"] = json!("unknown");
    assert_eq!(
        apply(&mut engine, cmd).unwrap_err(),
        Rejection::Incompatible
    );
    let mut fake = act(&initial, "edition.quote", json!({"copies":1,"inks":1}));
    fake["scope"] = json!("review");
    assert!(serde_json::from_value::<Event>(fake).is_err());
    assert_eq!(engine.view().unwrap().stamp, initial.view.stamp);
}

#[test]
fn close_drops_the_entire_engine_instance() {
    let (mut engine, pending) = pending();
    assert!(engine.step(Event::Close).unwrap().is_none());
    assert!(engine.view().is_none());
    let old = act(&pending, "reservation.confirm", json!({}));
    assert_eq!(
        apply(&mut engine, old.clone()).unwrap_err(),
        Rejection::NotOpen
    );
    let new = apply(
        &mut engine,
        json!({"type":"open","generation":"two","scope":"public","profile":ACTIVE}),
    )
    .unwrap();
    assert_eq!(new.view.phase, Phase::Blank);
    assert!(new.view.data.get("workshop").is_none());
    assert_eq!(apply(&mut engine, old).unwrap_err(), Rejection::StaleView);
}

#[test]
fn local_module_has_no_effect_and_has_bounded_undo() {
    let (mut engine, mut frame) = start();
    for count in 1..=100 {
        frame = apply(
            &mut engine,
            act(&frame, "edition.quote", json!({"copies":count,"inks":4})),
        )
        .unwrap();
        assert!(frame.effect.is_none());
        let q = &frame.view.data["quote"];
        assert_eq!(q["copies"], count);
        assert_eq!(q["impressions"], q["sheets"].as_u64().unwrap() * 4);
    }
    for _ in 0..16 {
        frame = apply(&mut engine, act(&frame, "edition.undo", json!({}))).unwrap();
    }
    assert_eq!(frame.view.data["quote"]["copies"], 84);
    assert_eq!(
        apply(&mut engine, act(&frame, "edition.undo", json!({}))).unwrap_err(),
        Rejection::NotAllowed
    );
}

// Independent of the Go protection for cart versions. Keep every input to
// the review identical except the delivery terms, including cart revision.
#[test]
fn review_is_bound_to_delivery_terms_even_if_the_total_is_unchanged() {
    let fact = |revision: u32, free: u32, fee: u32| {
        json!({
            "revision": revision, "cartRevision": 2, "reference": "read", "nextReference":"m2",
            "subject":"none", "outcome":"read", "orders":[],
            "delivery": { "freeFromKrw": free, "feeKrw": fee },
            "products": [{ "sku":"blue", "title":"블루 가든","category":"art",
                "unitKrw":28000, "available":84, "quantity":2 }]
        })
    };
    for (free, fee, retained) in [
        (50000, 3000, true),
        (55000, 3000, false),
        (50000, 3500, false),
    ] {
        let (mut engine, frame) = start();
        let read = apply(&mut engine, act(&frame, "market.read", json!({}))).unwrap();
        let cart = apply(&mut engine, reply(&read, fact(2, 50000, 3000))).unwrap();
        let review = apply(&mut engine, act(&cart, "market.review", json!({}))).unwrap();
        assert!(review.effect.is_none());
        assert_eq!(review.view.data["storefront"]["totalKrw"], 56000);
        let order = act(&review, "market.order", json!({}));
        let read = apply(&mut engine, act(&review, "market.read", json!({}))).unwrap();
        let now = apply(&mut engine, reply(&read, fact(3, free, fee))).unwrap();
        let row = &now.view.data["storefront"];
        assert_eq!(row["totalKrw"], 56000);
        assert_eq!(row["freeShippingFromKrw"], free);
        assert_eq!(row["baseShippingKrw"], fee);
        assert_eq!(row["products"][0]["canDecrease"], true);
        assert_eq!(
            row["reviewing"], retained,
            "free threshold {free}, fee {fee}"
        );
        assert_eq!(row["reviewInvalidatedAt"], if retained { 0 } else { 3 });
        assert!(now.effect.is_none());
        assert_eq!(apply(&mut engine, order).unwrap_err(), Rejection::StaleView);
        if !retained {
            assert_eq!(
                apply(&mut engine, act(&now, "market.order", json!({}))).unwrap_err(),
                Rejection::NotAllowed
            );
            let read = apply(&mut engine, act(&now, "market.read", json!({}))).unwrap();
            let again = apply(&mut engine, reply(&read, fact(4, free, fee))).unwrap();
            assert_eq!(again.view.data["storefront"]["reviewInvalidatedAt"], 3);
            let current = apply(&mut engine, act(&again, "market.review", json!({}))).unwrap();
            assert_eq!(current.view.data["storefront"]["reviewInvalidatedAt"], 0);
            assert!(current.effect.is_none());
        }
    }
}

#[test]
fn adjustment_is_a_closed_input_even_before_dispatch() {
    let action: kkwari_engine::Action = serde_json::from_value(json!("market.adjust")).unwrap();
    let rule = action.rule();
    for direction in ["add", "less", "remove"] {
        assert!(rule.accepts(&json!({"sku": "blue", "direction": direction})));
    }
    for direction in [
        json!("plus"),
        json!("ADD"),
        json!("1"),
        json!(true),
        json!(1),
        Value::Null,
    ] {
        assert!(
            !rule.accepts(&json!({"sku":"blue", "direction": direction})),
            "{direction:?}"
        );
    }
}
