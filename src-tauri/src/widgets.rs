//! Pop-out widget windows ("widget-prices", "widget-total-<portfolio>", "widget-asset-<asset>").
//!
//! They show saved data. The one thing they write is their own settings row: where the window is,
//! its size, whether it stays on top and whether it is open (so it comes back after a restart).
//! capabilities/widgets.json lets them call this command and no other one that writes.

use crate::db::DbState;
use serde::{Deserialize, Serialize};
use tauri::{State, Window};

/// What a widget window saves about itself. Which widget it is comes from the window's label.
#[derive(Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WidgetPlace {
    open: bool,
    on_top: bool,
    x: Option<f64>,
    y: Option<f64>,
    w: Option<f64>,
    h: Option<f64>,
}

/// The saved row, in the shape the frontend reads (parseWidgetConfig in src/state/widgets.ts).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WidgetConfig<'a> {
    label: &'a str,
    kind: &'static str,
    #[serde(rename = "ref")]
    reference: u64,
    open: bool,
    on_top: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    x: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    y: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    w: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    h: Option<i64>,
}

/// Kind and id of the widget a window label names (as widgetLabel() in src/state/widgets.ts makes
/// it); None for any other window.
fn widget_of(label: &str) -> Option<(&'static str, u64)> {
    if label == "widget-prices" {
        return Some(("prices", 0));
    }
    let (kind, id) = label.strip_prefix("widget-")?.split_once('-')?;
    let kind = match kind {
        "total" => "total",
        "asset" => "asset",
        _ => return None,
    };
    let reference: u64 = id.parse().ok()?;
    // Only the exact label the app gives such a widget ("widget-asset-12", never "widget-asset-012").
    (format!("widget-{kind}-{reference}") == label).then_some((kind, reference))
}

/// Settings key and JSON value a widget window saves about itself; None when `label` is no widget's.
fn own_row(label: &str, place: &WidgetPlace) -> Option<(String, String)> {
    let (kind, reference) = widget_of(label)?;
    // Whole logical pixels, as the frontend measures them.
    let px = |v: Option<f64>| v.filter(|v| v.is_finite()).map(|v| v.round() as i64);
    let config = WidgetConfig {
        label,
        kind,
        reference,
        open: place.open,
        on_top: place.on_top,
        x: px(place.x),
        y: px(place.y),
        w: px(place.w),
        h: px(place.h),
    };
    let value = serde_json::to_string(&config).ok()?;
    Some((format!("widget:{label}"), value))
}

/// A widget window saves its place, size, "keep on top" and whether it is open. Always in its own
/// row: the label comes from Tauri, never from the request.
#[tauri::command]
pub fn widget_save(
    window: Window,
    db: State<'_, DbState>,
    place: WidgetPlace,
) -> Result<(), String> {
    let (key, value) =
        own_row(window.label(), &place).ok_or("only a widget window can save its place")?;
    db.set_setting(&key, &value)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn place(json: &str) -> WidgetPlace {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn a_widget_saves_its_own_row_in_the_shape_the_app_reads() {
        let p = place(r#"{"open":true,"onTop":false,"x":120,"y":-80.4,"w":320,"h":190}"#);
        assert_eq!(
            own_row("widget-total-0", &p),
            Some((
                "widget:widget-total-0".to_string(),
                r#"{"label":"widget-total-0","kind":"total","ref":0,"open":true,"onTop":false,"x":120,"y":-80,"w":320,"h":190}"#.to_string()
            ))
        );
        // Not measured yet: no place is saved, and the window opens in the middle next time.
        let (_, value) =
            own_row("widget-prices", &place(r#"{"open":false,"onTop":true}"#)).unwrap();
        assert_eq!(
            value,
            r#"{"label":"widget-prices","kind":"prices","ref":0,"open":false,"onTop":true}"#
        );
        let (key, value) = own_row(
            "widget-asset-12",
            &place(r#"{"open":true,"onTop":true,"x":null}"#),
        )
        .unwrap();
        assert_eq!(key, "widget:widget-asset-12");
        assert!(value.contains(r#""kind":"asset","ref":12,"#), "{value}");
        assert!(!value.contains(r#""x""#), "{value}");
    }

    #[test]
    fn only_widget_windows_have_a_row_to_save() {
        let p = place(r#"{"open":true,"onTop":true}"#);
        for label in [
            "main",
            "widget-",
            "widget-total",
            "widget-total-",
            "widget-total-x",
            "widget-total--1",
            "widget-total-+1",
            "widget-total-007",
            "widget-total-1-2",
            "widget-prices-2",
            "widget-evil-1",
        ] {
            assert_eq!(own_row(label, &p), None, "{label}");
        }
    }

    #[test]
    fn the_request_cannot_choose_the_row() {
        // A label, kind or id sent along is ignored: the row always follows the calling window.
        let p =
            place(r#"{"label":"widget-asset-3","kind":"asset","ref":3,"open":true,"onTop":true}"#);
        let (key, value) = own_row("widget-total-0", &p).unwrap();
        assert_eq!(key, "widget:widget-total-0");
        assert!(
            value.starts_with(r#"{"label":"widget-total-0","kind":"total","ref":0,"#),
            "{value}"
        );
    }
}
