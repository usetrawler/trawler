const MODEL_FAULT = /^(the model\b|the provider's content filter\b|No output generated|No object generated)/;

export const isModelFault = (job: { stopped_by: string | null }, detail: string) => job.stopped_by === "error" && MODEL_FAULT.test(detail);
