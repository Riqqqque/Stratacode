import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";

export function useSidebarForecasts() {
  return useLocalStorage("stratacode:sidebar-forecasts", true, Schema.Boolean);
}
