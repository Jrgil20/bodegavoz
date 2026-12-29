export type LogFields = Record<string, unknown>;
export type Logger = (event: string, fields?: LogFields) => void;

/** One JSON object per line. */
export const consoleLogger: Logger = (event, fields = {}) => {
  console.log(JSON.stringify({ time: new Date().toISOString(), event, ...fields }));
};
