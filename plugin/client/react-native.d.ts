// Typecheck-only stand-in: the app provides react-native at runtime (plugin client bundles may import it), so the plugin does not install it.
declare module "react-native" {
  import type { ComponentType } from "react";
  export const View: ComponentType<Record<string, unknown>>;
  export const Text: ComponentType<Record<string, unknown>>;
  export const Pressable: ComponentType<Record<string, unknown>>;
}
