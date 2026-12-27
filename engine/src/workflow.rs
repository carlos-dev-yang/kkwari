//! All effects are proposals. The kernel checks the feature, phase edge,
//! request schema, access and write budget before committing a new state.
use super::*;

#[derive(Clone, Copy)]
pub struct Context {
    pub phase: Phase,
    pub scope: Scope,
    pub profile: Profile,
}

pub type Decision = Result<Change, Rejection>;

pub struct Change {
    pub(crate) phase: Phase,
    pub(crate) request: Option<(Action, Value, u32)>,
    pub(crate) code: Option<Problem>,
}

impl Change {
    pub fn to(phase: Phase) -> Self {
        Self {
            phase,
            request: None,
            code: None,
        }
    }
    #[allow(dead_code)] // A local-only build has no Request variants.
    pub(crate) fn issue(phase: Phase, action: Action, input: Value) -> Self {
        Self {
            phase,
            request: Some((action, input, 0)),
            code: None,
        }
    }
    pub fn after(mut self, ms: u32) -> Self {
        if let Some((_, _, delay)) = &mut self.request {
            *delay = ms
        }
        self
    }
    pub fn error(mut self, code: Problem) -> Self {
        self.code = Some(code);
        self
    }
}

// The generated table has a typed arm per module. The active state only
// contains one workflow and never a bag of fields from unrelated features.
macro_rules! register {
    ($($variant:ident => $id:ident),*)=>{
        #[derive(Debug,Clone,Copy,PartialEq,Eq)]
        pub enum Module {$($variant),*}
        #[derive(Clone,Debug)]
        pub(crate) enum Store{Vacant,$($variant(Box<$id::State>)),*}
        impl Module{
            fn start(self)->Store{match self{$(Self::$variant=>Store::$variant(Box::default())),*}}
        }
        impl Store{
            pub(crate) fn permits(&self,action:Action)->bool{
                match self{
                    // Use the same feature predicate to advertise and accept
                    // the first command, before a workflow has been allocated.
                    Self::Vacant=>match action.rule().owner{
                        $(Module::$variant=>$id::Handler::allows(&$id::State::default(),action)),*
                    },
                    $(Self::$variant(state)=>action.rule().owner==Module::$variant && $id::Handler::allows(&**state,action)),*
                }
            }
            pub(crate) fn edge(&self,from:Phase,to:Phase)->bool{
                match self{Self::Vacant=>false,$(Self::$variant(_)=>$id::edge(from,to)),*}
            }
            pub(crate) fn dispatch(&mut self,ctx:Context,action:Action,input:&Value)->Decision{
                if let Self::Vacant=self{*self=action.rule().owner.start()}
                match self{Self::Vacant=>Err(Rejection::NotOpen),$(Self::$variant(state)=>$id::Handler::dispatch(&mut **state,ctx,$id::decode(action,input)?)),*}
            }
            pub(crate) fn settle(&mut self,ctx:Context,effect:&Effect,response:Value)->Decision{
                match self{Self::Vacant=>Err(Rejection::StaleReply),$(Self::$variant(state)=>$id::receive(state,ctx,effect,response)),*}
            }
            pub(crate) fn expire(&mut self,ctx:Context,revision:u32)->Option<Change>{
                match self{Self::Vacant=>None,$(Self::$variant(state)=>$id::Handler::expire(&mut **state,ctx,revision)),*}
            }
            pub(crate) fn project(&self,ctx:Context)->Result<(Value,Option<&'static str>),Rejection>{
                match self{
                    Self::Vacant=>Ok((Value::Object(Default::default()),None)),
                    $(Self::$variant(state)=>Ok((
                        $id::Handler::view(&**state,ctx).publish(ctx)?,
                        $id::Handler::guidance(&**state,ctx)
                    ))),*
                }
            }
        }
    }
}
include!(concat!(env!("OUT_DIR"), "/registry.rs"));
