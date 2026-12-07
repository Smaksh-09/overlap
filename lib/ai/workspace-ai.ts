export function workspaceAiEnabled(settings: unknown, env = process.env) {
  return env.AI_ENABLED !== "false" &&
    !(settings && typeof settings === "object" && "aiEnabled" in settings && settings.aiEnabled === false);
}
