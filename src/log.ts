export type Log = (
  level: "info" | "error",
  event: string,
  fields?: Record<string, unknown>,
) => void;

/** 한 줄에 JSON 하나씩 남긴다. 본문, 서명, 비밀값은 넘기지 않는다. */
export const logToStdout: Log = (level, event, fields = {}) => {
  console.log(JSON.stringify({ time: new Date().toISOString(), level, event, ...fields }));
};
