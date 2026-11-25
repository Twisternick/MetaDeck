// A list with a fixed capacity, stored inline. The AI copies the whole game state for every move it weighs; with
// growable lists (Vec) each copy took a dozen or more heap allocations, and the heap's lock is shared by every
// thread, so on a 32-thread CPU the threads spent most of their time queued on it. Inline lists make a state copy
// a plain memory copy (only the used part of each list is copied) with no allocation and no lock.

use std::mem::MaybeUninit;
use std::ops::{Deref, DerefMut};

pub struct ArrVec<T: Copy, const N: usize> { len: u32, buf: [MaybeUninit<T>; N] }

impl<T: Copy, const N: usize> ArrVec<T, N> {
    #[inline] pub fn new() -> Self { ArrVec { len: 0, buf: [const { MaybeUninit::uninit() }; N] } }
    #[inline]
    pub fn push(&mut self, x: T) {
        assert!((self.len as usize) < N, "ArrVec full ({N}): raise its capacity in the simulator");
        self.buf[self.len as usize] = MaybeUninit::new(x);
        self.len += 1;
    }
    #[inline] pub fn pop(&mut self) -> Option<T> { if self.len == 0 { None } else { self.len -= 1; Some(unsafe { self.buf[self.len as usize].assume_init() }) } }
    pub fn insert(&mut self, at: usize, x: T) {
        let len = self.len as usize;
        assert!(at <= len && len < N, "ArrVec insert out of range or full ({N})");
        unsafe { std::ptr::copy(self.buf.as_ptr().add(at), self.buf.as_mut_ptr().add(at + 1), len - at); }
        self.buf[at] = MaybeUninit::new(x);
        self.len += 1;
    }
    pub fn remove(&mut self, at: usize) -> T {
        let len = self.len as usize;
        assert!(at < len, "ArrVec remove out of range");
        let x = unsafe { self.buf[at].assume_init() };
        unsafe { std::ptr::copy(self.buf.as_ptr().add(at + 1), self.buf.as_mut_ptr().add(at), len - at - 1); }
        self.len -= 1;
        x
    }
    pub fn retain(&mut self, keep: impl Fn(&T) -> bool) {
        let mut n = 0;
        for i in 0..self.len as usize {
            let x = unsafe { self.buf[i].assume_init() };
            if keep(&x) { self.buf[n] = MaybeUninit::new(x); n += 1; }
        }
        self.len = n as u32;
    }
    #[inline] pub fn clear(&mut self) { self.len = 0; }
    pub fn extend_from(&mut self, other: &[T]) { for &x in other { self.push(x); } }
}

impl<T: Copy, const N: usize> Deref for ArrVec<T, N> {
    type Target = [T];
    #[inline] fn deref(&self) -> &[T] { unsafe { std::slice::from_raw_parts(self.buf.as_ptr() as *const T, self.len as usize) } }
}
impl<T: Copy, const N: usize> DerefMut for ArrVec<T, N> {
    #[inline] fn deref_mut(&mut self) -> &mut [T] { unsafe { std::slice::from_raw_parts_mut(self.buf.as_mut_ptr() as *mut T, self.len as usize) } }
}
// Copies only the used part.
impl<T: Copy, const N: usize> Clone for ArrVec<T, N> {
    #[inline]
    fn clone(&self) -> Self {
        let mut out = ArrVec::new();
        unsafe { std::ptr::copy_nonoverlapping(self.buf.as_ptr(), out.buf.as_mut_ptr(), self.len as usize); }
        out.len = self.len;
        out
    }
}
impl<T: Copy, const N: usize> Default for ArrVec<T, N> { fn default() -> Self { Self::new() } }
impl<T: Copy, const N: usize> FromIterator<T> for ArrVec<T, N> {
    fn from_iter<I: IntoIterator<Item = T>>(it: I) -> Self { let mut v = Self::new(); for x in it { v.push(x); } v }
}
impl<'a, T: Copy, const N: usize> IntoIterator for &'a ArrVec<T, N> {
    type Item = &'a T; type IntoIter = std::slice::Iter<'a, T>;
    fn into_iter(self) -> Self::IntoIter { self.iter() }
}
impl<T: Copy + std::fmt::Debug, const N: usize> std::fmt::Debug for ArrVec<T, N> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result { (**self).fmt(f) }
}
