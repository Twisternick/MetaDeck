// A small JSON reader and writer, so the simulator has no dependencies to download.

use std::collections::BTreeMap;
use std::fmt::Write;

#[derive(Debug, Clone)]
pub enum Json {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<Json>),
    Obj(Vec<(String, Json)>),
}

impl Json {
    pub fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Obj(fields) => fields.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }
    pub fn at(&self, key: &str) -> &Json {
        self.get(key).unwrap_or_else(|| panic!("data.json: missing field `{key}`"))
    }
    pub fn num(&self) -> f64 {
        match self { Json::Num(n) => *n, _ => panic!("data.json: expected a number, got {self:?}") }
    }
    pub fn int(&self) -> i32 { self.num() as i32 }
    pub fn str(&self) -> &str {
        match self { Json::Str(s) => s, _ => panic!("data.json: expected a string, got {self:?}") }
    }
    pub fn bool(&self) -> bool { matches!(self, Json::Bool(true)) }
    pub fn arr(&self) -> &[Json] {
        match self { Json::Arr(a) => a, _ => panic!("data.json: expected an array") }
    }
    pub fn obj(&self) -> &[(String, Json)] {
        match self { Json::Obj(o) => o, _ => panic!("data.json: expected an object") }
    }
    pub fn opt_str(&self, key: &str) -> Option<&str> {
        match self.get(key) { Some(Json::Str(s)) => Some(s), _ => None }
    }
}

pub fn parse(text: &str) -> Json {
    let mut p = Parser { s: text.as_bytes(), i: 0 };
    let v = p.value();
    p.ws();
    assert!(p.i == p.s.len(), "data.json: trailing characters at {}", p.i);
    v
}

struct Parser<'a> { s: &'a [u8], i: usize }

impl Parser<'_> {
    fn ws(&mut self) { while self.i < self.s.len() && matches!(self.s[self.i], b' ' | b'\n' | b'\r' | b'\t') { self.i += 1; } }
    fn value(&mut self) -> Json {
        self.ws();
        match self.s[self.i] {
            b'{' => {
                self.i += 1;
                let mut out = Vec::new();
                self.ws();
                if self.s[self.i] == b'}' { self.i += 1; return Json::Obj(out); }
                loop {
                    self.ws();
                    let k = self.string();
                    self.ws();
                    assert_eq!(self.s[self.i], b':');
                    self.i += 1;
                    let v = self.value();
                    out.push((k, v));
                    self.ws();
                    match self.s[self.i] { b',' => self.i += 1, b'}' => { self.i += 1; return Json::Obj(out); } c => panic!("data.json: unexpected `{}`", c as char) }
                }
            }
            b'[' => {
                self.i += 1;
                let mut out = Vec::new();
                self.ws();
                if self.s[self.i] == b']' { self.i += 1; return Json::Arr(out); }
                loop {
                    out.push(self.value());
                    self.ws();
                    match self.s[self.i] { b',' => self.i += 1, b']' => { self.i += 1; return Json::Arr(out); } c => panic!("data.json: unexpected `{}`", c as char) }
                }
            }
            b'"' => Json::Str(self.string()),
            b't' => { self.i += 4; Json::Bool(true) }
            b'f' => { self.i += 5; Json::Bool(false) }
            b'n' => { self.i += 4; Json::Null }
            _ => {
                let start = self.i;
                while self.i < self.s.len() && matches!(self.s[self.i], b'-' | b'+' | b'.' | b'e' | b'E' | b'0'..=b'9') { self.i += 1; }
                Json::Num(std::str::from_utf8(&self.s[start..self.i]).unwrap().parse().expect("data.json: bad number"))
            }
        }
    }
    fn string(&mut self) -> String {
        assert_eq!(self.s[self.i], b'"');
        self.i += 1;
        let mut out = Vec::new();
        loop {
            let c = self.s[self.i];
            self.i += 1;
            match c {
                b'"' => break,
                b'\\' => {
                    let e = self.s[self.i];
                    self.i += 1;
                    match e {
                        b'n' => out.push(b'\n'), b't' => out.push(b'\t'), b'r' => out.push(b'\r'), b'b' => out.push(8), b'f' => out.push(12),
                        b'u' => {
                            let hex = std::str::from_utf8(&self.s[self.i..self.i + 4]).unwrap();
                            self.i += 4;
                            let mut code = u32::from_str_radix(hex, 16).unwrap();
                            if (0xD800..0xDC00).contains(&code) && self.s[self.i] == b'\\' {
                                let lo = u32::from_str_radix(std::str::from_utf8(&self.s[self.i + 2..self.i + 6]).unwrap(), 16).unwrap();
                                self.i += 6;
                                code = 0x10000 + ((code - 0xD800) << 10) + (lo - 0xDC00);
                            }
                            let mut buf = [0u8; 4];
                            out.extend_from_slice(char::from_u32(code).unwrap_or('?').encode_utf8(&mut buf).as_bytes());
                        }
                        other => out.push(other),
                    }
                }
                _ => out.push(c),
            }
        }
        String::from_utf8(out).unwrap()
    }
}

// ---------------------------------------------------------------- writing

pub fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            c if (c as u32) < 0x20 => { let _ = write!(out, "\\u{:04x}", c as u32); }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

// A number as JS's JSON.stringify writes it (whole numbers without a decimal point).
pub fn num(x: f64) -> String {
    if x.is_finite() && x == x.trunc() && x.abs() < 1e15 { format!("{}", x as i64) } else if x.is_finite() { format!("{x}") } else { "null".into() }
}

// Writes JSON into a String with commas handled.
pub struct W { pub out: String, first: Vec<bool> }

impl W {
    pub fn new() -> Self { W { out: String::new(), first: vec![] } }
    fn sep(&mut self) {
        if let Some(f) = self.first.last_mut() { if !*f { self.out.push(','); } *f = false; }
    }
    pub fn key(&mut self, k: &str) -> &mut Self { self.sep(); self.out.push_str(&esc(k)); self.out.push(':'); if let Some(f) = self.first.last_mut() { *f = true; } self }
    pub fn obj(&mut self) -> &mut Self { self.sep(); self.out.push('{'); self.first.push(true); self }
    pub fn end_obj(&mut self) -> &mut Self { self.first.pop(); self.out.push('}'); if let Some(f) = self.first.last_mut() { *f = false; } self }
    pub fn arr(&mut self) -> &mut Self { self.sep(); self.out.push('['); self.first.push(true); self }
    pub fn end_arr(&mut self) -> &mut Self { self.first.pop(); self.out.push(']'); if let Some(f) = self.first.last_mut() { *f = false; } self }
    pub fn n(&mut self, x: f64) -> &mut Self { self.sep(); let s = num(x); self.out.push_str(&s); self }
    pub fn s(&mut self, x: &str) -> &mut Self { self.sep(); let s = esc(x); self.out.push_str(&s); self }
    pub fn raw(&mut self, x: &str) -> &mut Self { self.sep(); self.out.push_str(x); self }
    pub fn pair(&mut self, w: f64, n: f64) -> &mut Self { self.arr().n(w).n(n).end_arr() }
    // { key: [w, n], ... } from a map.
    pub fn pairs<K: std::fmt::Display>(&mut self, m: &BTreeMap<K, (f64, f64)>) -> &mut Self {
        self.obj();
        for (k, (w, n)) in m { self.key(&k.to_string()).pair(*w, *n); }
        self.end_obj()
    }
}
