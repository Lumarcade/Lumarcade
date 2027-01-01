import { z } from "zod";

export const WatermarkRegion = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  confidence: z.number().optional(),
  corner: z.string().optional(),
});
export type WatermarkRegion = z.infer<typeof WatermarkRegion>;

export const WatermarkDetectResponse = z.object({
  regions: WatermarkRegion.array(),
  image_width: z.number(),
  image_height: z.number(),
  lama_installed: z.boolean(),
});
export type WatermarkDetectResponse = z.infer<typeof WatermarkDetectResponse>;

export const WatermarkRemoveRequest = z.object({
  mask_png_base64: z.string().optional(),
  regions: WatermarkRegion.array().optional(),
  mode: z.enum(["auto", "lama", "fast"]).optional(),
  save: z.boolean().optional(),
});
export type WatermarkRemoveRequest = z.infer<typeof WatermarkRemoveRequest>;

export const WatermarkRemoveResponse = z.object({
  preview_data_url: z.string(),
  engine_used: z.enum(["lama_onnx", "opencv_fast"]),
  lama_installed: z.boolean(),
  fallback_reason: z.string().nullable(),
  saved: z.boolean(),
  new_image_hash: z.string().nullable(),
  output_filename: z.string().nullable(),
});
export type WatermarkRemoveResponse = z.infer<typeof WatermarkRemoveResponse>;
