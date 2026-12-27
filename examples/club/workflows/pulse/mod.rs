//! Validate one coherent observation before replacing the visible report.
//! Timestamps and counts arrive over the wire. No browser/server clock here.
use super::*;

#[derive(Default, Debug, Clone)]
pub struct State {
    report: Option<Report>,
    minutes: u32,
}

impl State {
    fn observe(&self, packet: Packet) -> Option<Report> {
        let Packet {
            revision,
            as_of,
            minutes,
            samples,
            sales,
            recent,
        } = packet;
        if minutes != self.minutes
            || self
                .report
                .as_ref()
                .is_some_and(|p| revision < p.sequence || as_of < p.as_of)
            || samples.is_empty()
            || samples.last()?.at.checked_add(u64::from(minutes) - 1) != Some(as_of)
            || samples
                .windows(2)
                .any(|p| p[0].at + u64::from(minutes) != p[1].at)
            || sales
                .iter()
                .enumerate()
                .any(|(i, p)| sales[..i].iter().any(|s| s.sku == p.sku))
            || recent
                .windows(2)
                .any(|p| p[0].event_number <= p[1].event_number)
            || recent.iter().any(|e| {
                e.at > as_of
                    || e.event_number > revision
                    || !matches!(
                        e.kind.as_str(),
                        "publish"
                            | "comment"
                            | "like"
                            | "delete"
                            | "order"
                            | "cancel"
                            | "printing"
                            | "shipped"
                    )
            })
        {
            return None;
        }
        Some(Report {
            sequence: revision,
            as_of,
            minutes,
            paused: false,
            request_count: samples.iter().map(|s| s.requests).sum(),
            order_count: samples.iter().map(|s| s.orders).sum(),
            revenue_krw: samples.iter().map(|s| s.amount_krw).sum(),
            action_count: samples.iter().map(|s| s.interactions).sum(),
            recent,
            points: samples,
            sales: sales
                .into_iter()
                .map(|s| Performance {
                    sku: s.sku,
                    title: s.title,
                    sold: s.sold,
                    available: s.available,
                    sales_krw: u64::from(s.unit_krw) * u64::from(s.sold),
                })
                .collect(),
        })
    }
}

impl Handler for State {
    fn dispatch(&mut self, _: Context, cmd: Command) -> Decision {
        let request = match cmd {
            Command::Read { minutes } => {
                if !matches!(minutes, 1 | 5 | 15) {
                    return Err(Rejection::InvalidInput);
                }
                self.minutes = minutes;
                Request::Read { minutes }
            }
            Command::Tick {} => Request::Tick {
                minutes: self.minutes,
            },
            Command::Pause {} => {
                self.report.as_mut().ok_or(Rejection::NotAllowed)?.paused = true;
                return Ok(Change::to(Phase::PulsePaused));
            }
            Command::Resume {} => Request::Resume {
                minutes: self.minutes,
            },
        };
        Ok(request.send(Phase::PulseLoading))
    }
    fn settle(&mut self, _: Context, _: &Effect, reply: Result<Reply, Problem>) -> Decision {
        let issue = match reply {
            Ok(Reply::Read(p) | Reply::Tick(p) | Reply::Resume(p)) => {
                if let Some(report) = self.observe(p) {
                    self.report = Some(report);
                    return Ok(Change::to(Phase::PulseReady));
                }
                Problem::InvalidResponse
            }
            Err(e) => e,
        };
        if issue == Problem::Forbidden {
            self.report = None
        }
        Ok(Change::to(Phase::PulseStale).error(issue))
    }
    fn view(&self, _: Context) -> Output {
        Output {
            report: self.report.clone(),
        }
    }
}
