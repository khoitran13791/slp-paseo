import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { createElement, useState } from "react";
import { Pressable, Text, View } from "react-native";

/** One muted line for a router message; pressing it shows the full text below (rev 5.16). */
export function CollapsedItem({ item, theme }: PluginTimelineItemProps<{ label: string; text: string }>) {
  const [open, setOpen] = useState(false);
  const { label, text } = item.data;
  return createElement(
    Pressable,
    { accessibilityRole: "button", accessibilityLabel: label, onPress: () => setOpen((v) => !v) },
    createElement(
      View,
      { style: { paddingVertical: 4 } },
      createElement(Text, { numberOfLines: 1, style: { color: theme.colors.foregroundMuted, fontSize: 13 } }, `${open ? "▾" : "▸"} ${label}`),
      open ? createElement(Text, { selectable: true, style: { color: theme.colors.foregroundMuted, fontSize: 13, marginTop: 4 } }, text) : null,
    ),
  );
}
