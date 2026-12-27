//! One service read, many local quantity changes. Expose only totals.
use super::*;

#[derive(Debug, Clone, Default)]
pub struct State {
    page: Option<(String, rules::Market)>,
    quantity: u32,
}

impl Handler for State {
    fn dispatch(&mut self, _: Context, cmd: Command) -> Decision {
        Ok(match cmd {
            Command::Compare { item_id, quantity } => {
                self.page = None;
                self.quantity = quantity;
                Request::Compare { item_id }.send(Phase::FetchingOffers)
            }
            Command::Resize { quantity } => {
                self.quantity = quantity;
                Change::to(Phase::Compared)
            }
        })
    }

    fn settle(&mut self, _: Context, effect: &Effect, reply: Result<Reply, Problem>) -> Decision {
        let error = match reply {
            Ok(Reply::Compare(page)) => {
                if effect.input["itemId"] == page.item_id
                    && let Some(market) = rules::Market::new(
                        page.offers
                            .into_iter()
                            .map(|o| rules::Offer {
                                vendor_id: o.vendor_id,
                                inventory: o.inventory,
                                unit_krw: o.unit_krw,
                                delivery_krw: o.delivery_krw,
                            })
                            .collect(),
                    )
                {
                    self.page = Some((page.item_id, market));
                    return Ok(Change::to(Phase::Compared));
                }
                Problem::InvalidResponse
            }
            Err(code) => code,
        };
        Ok(Change::to(Phase::OffersUnavailable).error(error))
    }

    fn view(&self, _: Context) -> Output {
        let quantity = self.quantity;
        let supply = self.page.as_ref().map(|(item_id, market)| Comparison {
            item_id: item_id.clone(),
            quantity,
            choices: market
                .rank(quantity)
                .into_iter()
                .map(|(id, total_krw)| Choice {
                    vendor_id: id.to_owned(),
                    total_krw,
                })
                .collect(),
        });
        Output { supply }
    }
}
