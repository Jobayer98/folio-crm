/** Whether a URL segment can be a record's ID at all. A link that fails this names nothing, so it is "not found". */
export const isRecordId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
