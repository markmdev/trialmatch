import { compileAction } from "./rules.js";

export function registerActions(actions) {
  actions.register(compileAction({ availability: "local-only" }));
}
