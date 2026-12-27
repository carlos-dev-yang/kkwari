//! The cart is authoritative in Go. Quantities, price review, offers and
//! recovery belong to the workflow. One command can issue at most one write.
use super::*;

mod history;

#[derive(Default, Debug, Clone)]
pub struct State {
    data: Option<Packet>,
    history: Option<OrderPage>,
    reviewing: bool,
    review_invalidated_at: u32,
    pending: Option<Pending>,
}

#[derive(Debug, Clone)]
enum Pending {
    Cart(String, u32),
    Clear,
    Order(u32),
    Cancel(String),
}

impl Product {
    // The offered controls and the submitted input use the same predicate.
    fn adjusted(&self, direction: Adjustment) -> Option<u32> {
        match direction {
            Adjustment::Add if self.quantity < self.available.min(10) => Some(self.quantity + 1),
            Adjustment::Less => self.quantity.checked_sub(1),
            Adjustment::Remove if self.quantity > 0 => Some(0),
            _ => None,
        }
    }
}

impl Packet {
    fn units(&self) -> u32 {
        self.products.iter().map(|p| p.quantity).sum()
    }
    fn subtotal(&self) -> u32 {
        self.products.iter().map(|p| p.unit_krw * p.quantity).sum()
    }
    fn shipping(&self) -> u32 {
        if (1..self.delivery.free_from_krw).contains(&self.subtotal()) {
            self.delivery.fee_krw
        } else {
            0
        }
    }
    fn total(&self) -> u32 {
        self.subtotal() + self.shipping()
    }
    fn shortage(&self) -> bool {
        self.products.iter().any(|p| p.available < p.quantity)
    }
    fn purchasable(&self) -> bool {
        self.units() > 0 && !self.shortage()
    }
    fn cancellable(&self, key: &str) -> bool {
        self.orders
            .iter()
            .any(|o| o.order_number == key && o.stage == Stage::Ordered)
    }
    fn coherent_receipt(&self) -> bool {
        let required = matches!(self.outcome.as_str(), "order" | "cancel");
        let Some(sale) = &self.confirmed else {
            return !required;
        };
        if !required || sale.order_number != self.subject {
            return false;
        }
        // A recovered receipt can be older than all visible purchases.
        match self.orders.iter().find(|o| o.order_number == self.subject) {
            Some(row) => row == sale,
            None => {
                self.orders.len() == 30 && self.orders.iter().all(|o| sale.placed_at <= o.placed_at)
            }
        }
    }
    fn consistent(&self) -> bool {
        self.next_reference != self.reference
            && self.next_reference != "read"
            && self.coherent_receipt()
            && !self.products.is_empty()
            && self
                .products
                .iter()
                .enumerate()
                .all(|(i, p)| !self.products[..i].iter().any(|q| p.sku == q.sku))
            && self.orders.iter().enumerate().all(|(i, p)| {
                !self.orders[..i]
                    .iter()
                    .any(|q| p.order_number == q.order_number)
            })
    }
    fn project(&self, reviewing: bool, review_invalidated_at: u32) -> Storefront {
        Storefront {
            sequence: self.revision,
            reviewing,
            review_invalidated_at,
            units: self.units(),
            subtotal_krw: self.subtotal(),
            free_shipping_from_krw: self.delivery.free_from_krw,
            base_shipping_krw: self.delivery.fee_krw,
            shipping_krw: self.shipping(),
            total_krw: self.total(),
            shortage: self.shortage(),
            outcome: self.outcome.clone(),
            subject: self.subject.clone(),
            products: self
                .products
                .iter()
                .map(|p| Line {
                    sku: p.sku.clone(),
                    title: p.title.clone(),
                    category: p.category,
                    unit_krw: p.unit_krw,
                    available: p.available,
                    quantity: p.quantity,
                    can_add: p.adjusted(Adjustment::Add).is_some(),
                    can_decrease: p.adjusted(Adjustment::Less).is_some(),
                    line_krw: p.unit_krw * p.quantity,
                    shortage: p.quantity > p.available,
                })
                .collect(),
            orders: self
                .orders
                .iter()
                .map(|o| Purchase {
                    order_number: o.order_number.clone(),
                    placed_at: o.placed_at,
                    stage: o.stage,
                    amount_krw: o.amount_krw,
                    items: o.items.clone(),
                    quantity: o.quantity,
                    can_cancel: o.stage == Stage::Ordered,
                })
                .collect(),
        }
    }
}

impl State {
    fn data(&self) -> Result<&Packet, Rejection> {
        self.data.as_ref().ok_or(Rejection::NotAllowed)
    }
    fn status(&self) -> Result<Request, Rejection> {
        Ok(Request::Status {
            reference: self.data()?.next_reference.clone(),
        })
    }
    fn matches(&self, d: &Packet) -> bool {
        if !d.consistent() {
            return false;
        }
        let Some(expected) = &self.pending else {
            return d.outcome == "read"
                && d.reference == "read"
                && d.subject == "none"
                && self.data.as_ref().is_none_or(|p| {
                    d.revision >= p.revision && d.cart_revision >= p.cart_revision
                });
        };
        let Some(old) = &self.data else { return false };
        if d.revision <= old.revision
            || d.reference != old.next_reference
            || d.cart_revision < old.cart_revision
        {
            return false;
        }
        // A status lookup may contain a newer cart than the one this write made.
        let latest = old.cart_revision.checked_add(1) == Some(d.cart_revision);
        match expected {
            Pending::Cart(sku, n) => {
                d.outcome == "cart"
                    && d.subject == *sku
                    && d.cart_revision > old.cart_revision
                    && (!latest || d.products.iter().any(|p| &p.sku == sku && p.quantity == *n))
            }
            Pending::Clear => {
                d.outcome == "clear"
                    && d.subject == "none"
                    && d.cart_revision > old.cart_revision
                    && (!latest || d.units() == 0)
            }
            Pending::Order(amount) => {
                d.outcome == "order"
                    && d.cart_revision > old.cart_revision
                    && (!latest || d.units() == 0)
                    && d.confirmed
                        .as_ref()
                        .is_some_and(|o| o.amount_krw == *amount && o.quantity == old.units())
            }
            Pending::Cancel(number) => {
                d.outcome == "cancel"
                    && d.subject == *number
                    && d.confirmed.as_ref().is_some_and(|o| {
                        o.stage == Stage::Cancelled
                            && old.orders.iter().any(|before| {
                                before.order_number == *number
                                    && before.amount_krw == o.amount_krw
                                    && before.quantity == o.quantity
                                    && before.items == o.items
                                    && before.placed_at == o.placed_at
                            })
                    })
            }
        }
    }
}

impl Handler for State {
    fn allows(&self, action: Action) -> bool {
        match action {
            Action::MarketReview => self.data.as_ref().is_some_and(Packet::purchasable),
            Action::MarketClear => self.data.as_ref().is_some_and(|d| d.units() > 0),
            Action::MarketCancel => self
                .data
                .as_ref()
                .is_some_and(|d| d.orders.iter().any(|o| o.stage == Stage::Ordered)),
            _ => true,
        }
    }
    fn dispatch(&mut self, _: Context, command: Command) -> Decision {
        match command {
            Command::Read {} => return Ok(Request::Read {}.send(Phase::MarketLoading)),
            Command::History { cursor } => return history::request(cursor),
            Command::Review {} => {
                self.reviewing = true;
                self.review_invalidated_at = 0;
                return Ok(Change::to(Phase::MarketReview));
            }
            Command::Back {} => {
                self.reviewing = false;
                return Ok(Change::to(Phase::MarketReady));
            }
            Command::Status {} => return Ok(self.status()?.send(Phase::MarketUnknown)),
            _ => (),
        }
        let data = self.data()?;
        let reference = data.next_reference.clone();
        let cart_revision = data.cart_revision;
        let (pending, request) = match command {
            Command::Adjust { sku, direction } => {
                let item = data
                    .products
                    .iter()
                    .find(|p| p.sku == sku)
                    .ok_or(Rejection::InvalidInput)?;
                let quantity = item.adjusted(direction).ok_or(Rejection::NotAllowed)?;
                (
                    Pending::Cart(sku.clone(), quantity),
                    Request::Adjust {
                        reference,
                        cart_revision,
                        sku,
                        quantity,
                    },
                )
            }
            Command::Clear {} => (
                Pending::Clear,
                Request::Clear {
                    reference,
                    cart_revision,
                },
            ),
            Command::Order {} if self.reviewing && data.purchasable() => (
                Pending::Order(data.total()),
                Request::Order {
                    reference,
                    cart_revision,
                    due_krw: data.total(),
                },
            ),
            Command::Cancel { order_number } if data.cancellable(&order_number) => (
                Pending::Cancel(order_number.clone()),
                Request::Cancel {
                    reference,
                    order_number,
                },
            ),
            _ => return Err(Rejection::NotAllowed),
        };
        self.pending = Some(pending);
        Ok(request.send(Phase::MarketSaving))
    }

    fn settle(&mut self, ctx: Context, effect: &Effect, reply: Result<Reply, Problem>) -> Decision {
        if effect.action == Action::MarketHistory {
            return self.receive_history(effect, reply);
        }
        let code = match reply {
            Ok(
                Reply::Read(d)
                | Reply::Adjust(d)
                | Reply::Clear(d)
                | Reply::Order(d)
                | Reply::Cancel(d)
                | Reply::Status(d),
            ) if self.matches(&d) => {
                // Reviewed prices, delivery terms and quantities must all still match.
                // Only an authoritative refresh can invalidate an open review.
                // A successful order, a voluntary exit or an unknown receipt cannot.
                let checking = self.reviewing && self.pending.is_none();
                self.reviewing = checking
                    && d.purchasable()
                    && self.data.as_ref().is_some_and(|old| {
                        old.cart_revision == d.cart_revision
                            && old.delivery == d.delivery
                            && old.products.iter().filter(|p| p.quantity != 0).all(|p| {
                                d.products.iter().any(|i| {
                                    i.sku == p.sku
                                        && i.quantity == p.quantity
                                        && i.unit_krw == p.unit_krw
                                })
                            })
                            && old.units() == d.units()
                    });
                if checking && !self.reviewing {
                    self.review_invalidated_at = d.revision;
                } else if self.pending.is_some() {
                    self.review_invalidated_at = 0;
                }
                self.pending = None;
                self.data = Some(d);
                return Ok(Change::to(if self.reviewing {
                    Phase::MarketReview
                } else {
                    Phase::MarketReady
                }));
            }
            Err(e) => e,
            _ => Problem::InvalidResponse,
        };
        if matches!(
            code,
            Problem::Transport
                | Problem::InvalidResponse
                | Problem::Unavailable
                | Problem::RateLimited
        ) {
            if ctx.phase == Phase::MarketSaving {
                return Ok(self
                    .status()?
                    .send(Phase::MarketUnknown)
                    .after(150)
                    .error(code));
            }
            if ctx.phase == Phase::MarketUnknown {
                // The cart remains visible, but approval has been consumed.
                // Only an explicit status lookup can settle this receipt.
                self.reviewing = false;
                return Ok(Change::to(Phase::MarketUnknown).error(code));
            }
        }
        self.pending = None;
        self.reviewing = false;
        if code == Problem::Forbidden {
            self.review_invalidated_at = 0;
            self.data = None
        }
        Ok(Change::to(Phase::MarketStale).error(code))
    }
    fn view(&self, _: Context) -> Output {
        Output {
            history: self.history.clone(),
            storefront: self
                .data
                .as_ref()
                .map(|d| d.project(self.reviewing, self.review_invalidated_at)),
        }
    }
}
