//! 仅在产生应用文案处选语言。用户输入、查询结果及服务端错误始终按原文传递。
//! 中文字面量作为键，英文目录在编译期匹配，缺项或格式参数不一致会编译失败。

use std::sync::atomic::{AtomicBool, Ordering};

#[path = "i18n/en.rs"]
mod en;
pub(crate) use en::translation;

static ENGLISH: AtomicBool = AtomicBool::new(false);

// Rust 的并行单元测试不能更改其他测试使用的语言。
#[cfg(test)]
thread_local! {
    static TEST_ENGLISH: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

pub(crate) fn english() -> bool {
    #[cfg(test)]
    if TEST_ENGLISH.get() {
        return true;
    }
    ENGLISH.load(Ordering::Relaxed)
}

#[cfg(test)]
pub(crate) fn test_english() {
    TEST_ENGLISH.set(true);
}

pub(crate) fn set_english(value: bool) {
    ENGLISH.store(value, Ordering::Relaxed);
}

macro_rules! tr {
    ($text:tt) => {
        if $crate::i18n::english() {
            $crate::i18n::translation!($text)
        } else {
            $text
        }
    };
}

// 显式传入具名参数，保证翻译可调整顺序，且只对当前语言求值一次。
macro_rules! fmt {
    ($text:tt $($args:tt)*) => {
        if $crate::i18n::english() {
            format!($crate::i18n::translation!($text) $($args)*)
        } else {
            format!($text $($args)*)
        }
    };
}

pub(crate) use {fmt, tr};
