import type { DuplicateType } from "@librephotos/api-client";
import { IconBolt, IconCopy, IconPhoto } from "@tabler/icons-react";

export function getDuplicateTypeIcon(type: DuplicateType, size = 14) {
  switch (type) {
    case "exact_copy":
      return <IconCopy size={size} />;
    case "visual_duplicate":
      return <IconPhoto size={size} />;
    case "quick_match":
      return <IconBolt size={size} />;
    default:
      return <IconCopy size={size} />;
  }
}

export function getDuplicateTypeColor(type: DuplicateType): string {
  switch (type) {
    case "exact_copy":
      return "red";
    case "visual_duplicate":
      return "orange";
    case "quick_match":
      return "brand";
    default:
      return "gray";
  }
}
