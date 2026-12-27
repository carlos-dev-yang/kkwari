//! Only generate glue: typed command and request variants, projection types,
//! and one dispatch table. No rule, expectation or application behavior is
//! synthesized from a test or from implementation code.
use super::schema::*;
use proc_macro2::{Ident, TokenStream};
use quote::{format_ident, quote};

fn pascal(s: &str) -> Ident {
    format_ident!("{}{}", s[..1].to_ascii_uppercase(), &s[1..])
}
fn snake(s: &str) -> Ident {
    let mut name = String::new();
    for c in key(s).chars() {
        if c.is_ascii_uppercase() {
            name.push('_');
        }
        name.push(c.to_ascii_lowercase())
    }
    format_ident!("{name}")
}

impl Type {
    fn rust(&self) -> TokenStream {
        match self {
            Self::Range([_, hi]) if *hi <= u32::MAX.into() => quote!(u32),
            Self::Range(_) => quote!(u64),
            Self::Named(t) if t == "bool" => quote!(bool),
            Self::Named(t) if t == "id" || t.starts_with("text:") => quote!(String),
            Self::List(list) => {
                let item = format_ident!("{}", list.items);
                quote!(Vec<#item>)
            }
            Self::Named(t) => {
                let ident = format_ident!("{t}");
                quote!(#ident)
            }
        }
    }
    fn scalar(&self, spec: &Spec) -> TokenStream {
        match self {
            Self::List(_) => unreachable!("scalar declaration checked by schema"),
            Self::Range([lo, hi]) => quote!(Scalar::UInt(#lo,#hi)),
            Self::Named(t) if t == "bool" => quote!(Scalar::Boolean),
            Self::Named(t) if t == "id" => quote!(Scalar::Id),
            Self::Named(t) if spec.enums.contains_key(t) => {
                let values = &spec.enums[t];
                quote!(Scalar::Choice(&[#(#values),*]))
            }
            Self::Named(t) => {
                let n = t[5..].parse::<usize>().unwrap();
                quote!(Scalar::Text(#n))
            }
        }
    }
    fn decode(&self, k: &str, spec: &Spec) -> TokenStream {
        let ty = self.rust();
        match self {
            Self::List(_) => unreachable!("command declaration checked by schema"),
            Self::Range(_) => quote!(input[#k].as_u64().ok_or(Rejection::InvalidInput)? as #ty),
            Self::Named(t) if t == "bool" => {
                quote!(input[#k].as_bool().ok_or(Rejection::InvalidInput)?)
            }
            Self::Named(t) if spec.enums.contains_key(t) => {
                quote!(<#ty as crate::codec::Wire>::read(input[#k].clone()).ok_or(Rejection::InvalidInput)?)
            }
            Self::Named(_) => quote!(input[#k].as_str().ok_or(Rejection::InvalidInput)?.to_owned()),
        }
    }
    fn check(&self, spec: &Spec) -> TokenStream {
        match self {
            Self::Range([lo, hi]) => {
                if *hi <= u32::MAX.into() {
                    quote!((#lo..=#hi).contains(&u64::from(*v)))
                } else {
                    quote!((#lo..=#hi).contains(v))
                }
            }
            Self::Named(t) if t == "id" => quote!(valid_id(v)),
            Self::Named(t) if t.starts_with("text:") => {
                let n = t[5..].parse::<usize>().unwrap();
                quote!(!v.is_empty()&&v.chars().count()<=#n)
            }
            Self::Named(t) if spec.types.contains_key(t) => quote!(v.valid()),
            Self::List(list) => {
                let item = format_ident!("{}", list.items);
                let max = usize::from(list.max);
                quote!(v.len() <= #max && v.iter().all(#item::valid))
            }
            _ => quote!({
                let _ = v;
                true
            }),
        }
    }
}

fn fields(spec: &Spec, fs: &Fields) -> TokenStream {
    let all = fs.iter().map(|(s, ty)| {
        let k = key(s);
        let kind = ty.scalar(spec);
        let optional = k != s;
        quote!(Field{name:#k,kind:#kind,optional:#optional})
    });
    quote!(&[#(#all),*])
}

fn record(spec: &Spec, name: Ident, fields: &Fields, projection: bool) -> TokenStream {
    let mut members = vec![];
    // All field types admitted by the schema have an infallible
    // conversion to Value. Move strings into the tree without cloning
    // or instantiating a separate serde serializer for each record.
    let mut encoding = vec![];
    let mut valid = vec![];
    let mut decode = vec![];
    let mut copy = !projection;
    for (s, t) in fields {
        let ident = snake(s);
        let ty = t.rust();
        let k = key(s);
        let predicate = t.check(spec);
        copy &= matches!(t, Type::Range(_))
            || matches!(t,Type::Named(n) if n=="bool"||spec.enums.contains_key(n));
        if projection || s.ends_with('?') {
            encoding.push(
                quote!(if let Some(v)=row.#ident { crate::codec::put(&mut fields,#k,v.into()); };),
            );
            decode.push(quote!(#ident:row.optional(#k)?));
            members.push(quote!(pub #ident:Option<#ty>));
            valid.push(quote!(self.#ident.as_ref().is_none_or(|v|#predicate)));
        } else {
            encoding.push(quote!(crate::codec::put(&mut fields,#k,row.#ident.into());));
            decode.push(quote!(#ident:row.take(#k)?));
            members.push(quote!(pub #ident:#ty));
            valid.push(quote!({let v=&self.#ident;#predicate}));
        }
    }
    if valid.is_empty() {
        valid.push(quote!(true));
    }
    let predicate = if valid.len() == 1 {
        valid[0].clone()
    } else {
        quote!(#((#valid))&&*)
    };
    let traits = if projection {
        quote!(Default)
    } else if copy {
        quote!(Copy)
    } else {
        quote!()
    };
    let decoder = if projection {
        quote!()
    } else {
        quote! {
            impl crate::codec::Wire for #name {
                fn read(value:Value)->Option<Self> {
                    let mut row=crate::codec::Record::new(value)?;
                    let data=Self{#(#decode),*};
                    row.finish(data)
                }
            }
        }
    };
    quote! {
        #decoder
        impl From<#name> for Value {
            fn from(row:#name) -> Self {
                let _=&row;
                #[allow(unused_mut)] let mut fields=serde_json::Map::new();
                #(#encoding)*
                Value::Object(fields)
            }
        }
        #[derive(Debug,Clone,PartialEq,Eq,#traits)]
        pub struct #name{#(#members),*}
        impl #name {
            pub fn valid(&self)->bool{#predicate}
        }
    }
}

fn defs(spec: &Spec) -> TokenStream {
    let mut out = TokenStream::new();
    for (k, values) in &spec.enums {
        let ident = format_ident!("{k}");
        let variants = values.iter().map(|v| {
            let p = pascal(v);
            quote!(#p)
        });
        let encode = values.iter().map(|v| {
            let p = pascal(v);
            quote!(#ident::#p=>#v)
        });
        let decode = values.iter().map(|v| {
            let p = pascal(v);
            quote!(#v=>Some(Self::#p))
        });
        out.extend(quote! {
            #[derive(Debug,Clone,Copy,PartialEq,Eq)]
            pub enum #ident{#(#variants),*}
            impl From<#ident> for Value {
                fn from(item:#ident)->Self {
                    Self::String(match item { #(#encode),* }.to_owned())
                }
            }
            impl crate::codec::Wire for #ident {
                fn read(value:Value)->Option<Self> {
                    match value.as_str()? {#(#decode,)* _=>None}
                }
            }
        });
    }
    for (k, model) in &spec.types {
        out.extend(record(spec, format_ident!("{k}"), model, false))
    }
    let all = spec
        .output
        .iter()
        .chain(&spec.internal)
        .chain(&spec.review)
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    out.extend(record(spec, format_ident!("Output"), &all, true));
    let required = spec.required.iter().map(|(phase, fields)| {
        let phase = pascal(phase);
        let fields = fields.iter().map(|s| snake(s));
        quote!(Phase::#phase=>#(self.#fields.is_some())&&*)
    });
    let strip = spec.review.keys().map(|s| {
        let k = snake(s);
        quote!(self.#k=None;)
    });
    let redaction = if spec.review.is_empty() {
        quote!()
    } else {
        quote!(if scope!=Scope::Review{#(#strip)*})
    };
    out.extend(quote! {
        impl Output {
            #[allow(unused_mut,unused_variables)]
            pub(super) fn publish(mut self,ctx:Context)->Result<Value,Rejection>{
                let scope=ctx.scope;
                #redaction
                let valid=self.valid() && match ctx.phase{#(#required,)* _=>true};
                if !valid{return Err(Rejection::InvalidOutput)}
                Ok(self.into())
            }
        }
    });
    out
}

fn command_fields(fs: &Fields) -> TokenStream {
    let members = fs.iter().map(|(k, t)| {
        let i = snake(k);
        let ty = t.rust();
        if k.ends_with('?') {
            quote!(#i:Option<#ty>)
        } else {
            quote!(#i:#ty)
        }
    });
    quote!({#(#members),*})
}

// The paths have been checked against the catalogue. Compile requiredness
// for each step, relative to an item for list columns and the frame otherwise.
fn column(c: &super::view::Column, mut schema: &serde_json::Value) -> TokenStream {
    let (grant, unit, ko, en) = (&c.grant, &c.unit, &c.ko, &c.en);
    let (list, path) = if let Some((list, leaf)) = c.path.split_once("[].") {
        for key in list.split('.') {
            schema = &schema["properties"][key];
        }
        schema = &schema["items"];
        (quote!(Some(#list)), leaf)
    } else {
        (quote!(None), c.path.as_str())
    };
    let name = path.rsplit('.').next().unwrap();
    let fields = path.split('.').map(|key| {
        let required = schema["required"]
            .as_array()
            .unwrap()
            .iter()
            .any(|k| k == key);
        schema = &schema["properties"][key];
        quote!((#key, #required))
    });
    quote!(crate::view::Column{
        name:#name, list:#list, path:&[#(#fields),*], grant:#grant, unit:#unit, ko:#ko, en:#en
    })
}

pub fn generate(root: &str, specs: &[(String, Spec)]) -> TokenStream {
    let mut variants = vec![];
    let mut rules = vec![];
    let mut modules = vec![];
    let mut sources = vec![];
    let mut module_names = vec![];
    let mut grant_sets = vec![];
    let mut view_columns = vec![];
    let mut view_groups = vec![];
    let mut watches = vec![];
    let mut menus = vec![];
    let mut names = vec![];
    let mut phases = std::collections::BTreeSet::new();
    let mut exports = std::collections::BTreeSet::new();
    for (name, spec) in specs {
        let module = pascal(name);
        let mod_name = format_ident!("{name}");
        let file = format!("{root}/features/{name}/mod.rs");
        modules.push(module.clone());
        let grants = &spec.view.grants;
        let expiration = if let Some(source) = &spec.view.watch {
            watches.push(quote!(Module::#module=>Some(#source)));
            quote!(
                fn expire(&mut self, ctx: Context, revision: u32) -> Option<Change>;
            )
        } else {
            watches.push(quote!(Module::#module=>None));
            quote!(
                fn expire(&mut self, _: Context, _: u32) -> Option<Change> {
                    None
                }
            )
        };
        let groups = spec.view.groups.iter().map(|g| {
            let (path, ko, en) = (&g.path, &g.ko, &g.en);
            quote!(crate::view::Group{path:#path,ko:#ko,en:#en})
        });
        view_groups.push(quote!(Module::#module=>&[#(#groups),*]));
        let output = spec.object(&spec.output, true);
        let review = spec.object(&spec.review, true);
        let columns = spec.view.columns.iter().map(|c| {
            let root = c.path.split(['.', '[']).next().unwrap();
            column(
                c,
                if spec.review.contains_key(root) {
                    &review
                } else {
                    &output
                },
            )
        });
        module_names.push(quote!(#name=>Some(Module::#module)));
        grant_sets.push(quote!(Module::#module=>&[#(#grants),*]));
        view_columns.push(quote!(Module::#module=>&[#(#columns),*]));
        sources.push(mod_name.clone());
        let mut command_types = vec![];
        let mut decoding = vec![];
        let mut request_types = vec![];
        let mut reply_types = vec![];
        let mut parse_reply = vec![];
        let mut sending = vec![];
        let mut edge_matches = vec![];
        for (phase, destinations) in &spec.edges {
            phases.insert(phase.to_string());
            if destinations.is_empty() {
                continue;
            }
            let p = pascal(phase);
            let dest = destinations.iter().map(|s| pascal(s));
            edge_matches.push(quote!((Phase::#p,#(Phase::#dest)|*)));
        }
        let members = spec
            .commands
            .iter()
            .map(|c| format_ident!("{}{}", module, c.id));
        menus.push(quote!(Module::#module=>&[#(Action::#members),*]));
        for c in &spec.commands {
            let id = format_ident!("{}", c.id);
            let global = format_ident!("{}{}", module, id);
            let wire = &c.action;
            let grant = c.grant.as_deref().unwrap_or("public");
            let access = pascal(&c.access);
            let query = c
                .query
                .as_ref()
                .map_or(quote!(None), |root| quote!(Some(#root)));
            let scopes = c.scopes.iter().map(|s| pascal(s));
            let from = c.from.iter().map(|s| pascal(s));
            let input = fields(spec, &c.input);
            let request = c.request.as_ref().map_or(quote!(None), |r| {
                let fs = fields(spec, r);
                quote!(Some(#fs))
            });
            let recover = c.recover.as_ref().map_or(quote!(None), |r| {
                let id = format_ident!("{}{}", module, r);
                quote!(Some(Action::#id))
            });
            let before = c.before.as_ref().map_or(quote!(None), |r| {
                let id = format_ident!("{}{}", module, r);
                quote!(Some(Action::#id))
            });
            variants.push(quote!(#[serde(rename=#wire)] #global));
            names.push(quote!(Action::#global));
            rules.push(quote! {
                Self::#global=>&Rule {
                    owner:Module::#module, grant:#grant, access:Access::#access, scopes:&[#(Scope::#scopes),*],
                    phases:&[#(Phase::#from),*], fields:#input, request:#request, recover:#recover, before:#before,
                    query:#query
                }
            });
            let args = command_fields(&c.input);
            command_types.push(quote!(#id #args));
            let init = c.input.iter().map(|(k, t)| {
                let field = snake(k);
                let expr = t.decode(k, spec);
                quote!(#field:#expr)
            });
            decoding.push(quote! {Action::#global => Ok(Command::#id {#(#init),*})});
            if let Some(model) = &c.reply {
                let record = format_ident!("{model}");
                reply_types.push(quote!(#id(#record)));
                parse_reply.push(quote! {
                    Action::#global => <#record as crate::codec::Wire>::read(data)
                        .filter(#record::valid).map(Reply::#id).ok_or(Problem::InvalidResponse)
                });
            }
            if let Some(r) = &c.request {
                let args = command_fields(r);
                let vars = r.keys().map(|s| snake(s));
                let fields = r.keys().map(|s| {
                    let ident = snake(s);
                    let k = key(s);
                    let assign = quote!(crate::codec::put(&mut data,#k,Value::from(#ident)););
                    if s.ends_with('?') {
                        quote!(if let Some(#ident)=#ident{#assign})
                    } else {
                        assign
                    }
                });
                request_types.push(quote!(#id #args));
                sending.push(quote! {
                    Self::#id {#(#vars),*}=>{
                        #[allow(unused_mut)] let mut data=serde_json::Map::new();
                        #(#fields)*
                        Change::issue(phase, Action::#global, Value::Object(data))
                    }
                });
            }
        }
        let records = defs(spec);
        // Local modules have no reply surface. Every API response is
        // decoded into a checked variant before feature code may observe it.
        let (requests, settle) = if request_types.is_empty() {
            (
                quote! {
                    pub(super) fn receive(_: &mut State, _: Context, _: &Effect, _: Value) -> Decision {
                        Err(Rejection::StaleReply)
                    }
                },
                quote!(),
            )
        } else {
            (
                quote! {
                    pub enum Request {#(#request_types),*}
                    impl Request {pub fn send(self,phase:Phase)->Change{match self {#(#sending),*}}}
                    pub enum Reply { #(#reply_types),* }
                    #[allow(unreachable_patterns)]
                    pub(super) fn receive(state:&mut State,ctx:Context,effect:&Effect,response:Value)->Decision {
                        let checked = crate::codec::payload(response,ctx.profile.api).and_then(|data|
                            match effect.action { #(#parse_reply,)* _=>Err(Problem::InvalidResponse) });
                        Handler::settle(state,ctx,effect,checked)
                    }
                },
                quote!(
                    fn settle(
                        &mut self,
                        ctx: Context,
                        effect: &Effect,
                        response: Result<Reply, Problem>,
                    ) -> Decision;
                ),
            )
        };
        let own_rules =
            if std::path::Path::new(&format!("{root}/features/{name}/rules.rs")).is_file() {
                exports.insert(name);
                quote!(use super::shared_rules::#mod_name as rules;)
            } else {
                quote!()
            };
        exports.extend(spec.imports.iter());
        let imports = spec.imports.iter().map(|dep| {
            let id = format_ident!("{dep}");
            quote!(pub(super) use super::super::shared_rules::#id;)
        });
        // Place the absolute module path last. Its length must not affect
        // column locations that rustc embeds in the generated Wasm.
        let source = quote! {
            mod #mod_name {
                use super::*;
                #own_rules
                mod linked { #(#imports)* }
                pub use code::State;
                #records
                pub enum Command{#(#command_types),*}
                pub fn decode(action:Action,input:&Value)->Result<Command,Rejection>{
                    #[allow(unreachable_patterns)]
                    match action{#(#decoding,)* _=> Err(Rejection::NotAllowed)}
                }
                #requests
                pub fn edge(from:Phase,to:Phase)->bool{
                    matches!((from,to), #(#edge_matches)|*)
                }
                pub trait Handler {
                    fn allows(&self,_:Action)->bool {true}
                    fn dispatch(&mut self,ctx:Context,cmd:Command)->Decision;
                    fn view(&self,ctx:Context)->Output;
                    #expiration
                    #settle
                }
                #[forbid(unsafe_code)] #[path=#file] mod code;
            }
        };
        // Keep per-feature compiler diagnostics in a separate generated file.
        let path = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap())
            .join(format!("{name}.rs"));
        std::fs::write(&path, source.to_string()).unwrap();
    }
    let phase_variants = phases.iter().map(|s| {
        let ident = pascal(s);
        quote!(#[serde(rename=#s)] #ident)
    });
    let shared = exports.iter().map(|dep| {
        let id = format_ident!("{dep}");
        let path = format!("{root}/features/{dep}/rules.rs");
        quote!(#[forbid(unsafe_code)] #[path=#path] pub(super) mod #id;)
    });
    let generated = specs.iter().map(|(n, _)| {
        let f = format!("/{n}.rs");
        quote!(include!(concat!(env!("OUT_DIR"),#f));)
    });
    quote! {
        #[derive(Debug,Clone,Copy,PartialEq,Eq,Serialize,Deserialize)]
        pub enum Phase {#(#phase_variants),*}
        #[derive(Debug,Clone,Copy,PartialEq,Eq,Serialize,Deserialize)]
        pub enum Action {#(#variants),*}
        impl Action {
            pub fn rule(self)->&'static Rule{match self{#(#rules),*}}
        }
        pub const COMMANDS:&[Action]=&[#(#names),*];
        mod shared_rules { #(#shared)* }
        #(#generated)*
        register!{#(#modules => #sources),*}
        impl Module{
            pub(crate) fn named(name:&str)->Option<Self>{match name {#(#module_names,)*_=>None}}
            pub(crate) fn commands(self)->&'static [Action]{match self {#(#menus),*}}
            pub(crate) fn watch(self)->Option<&'static str>{match self {#(#watches),*}}
            pub(crate) fn grants(self)->&'static [&'static str]{match self {#(#grant_sets),*}}
            pub(crate) fn groups(self)->&'static [crate::view::Group]{match self {#(#view_groups),*}}
            pub(crate) fn columns(self)->&'static [crate::view::Column]{match self {#(#view_columns),*}}
        }
    }
}
