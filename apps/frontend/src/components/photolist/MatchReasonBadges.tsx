import { useTranslation } from "react-i18next";
import classes from "./MatchReasonBadges.module.css";

const REASON_KEYS = {
  filename: "phototile.matchReason.filename",
  ocr: "phototile.matchReason.ocr",
  caption: "phototile.matchReason.caption",
  person: "phototile.matchReason.person",
  location: "phototile.matchReason.location",
  tag: "phototile.matchReason.tag",
} as const;

type ReasonKey = keyof typeof REASON_KEYS;

function isReasonKey(value: string): value is ReasonKey {
  return Object.prototype.hasOwnProperty.call(REASON_KEYS, value);
}

const MAX_VISIBLE_BADGES = 2;

/**
 * Lightweight search-hit reason pills rendered in a tile's bottom-right corner.
 * Caps visible pills at 2 (+N overflow) so the photo subject remains unobstructed on desktop and mobile.
 */
export function MatchReasonBadges({ reasons }: Readonly<{ reasons?: string[] | null }>) {
  const { t } = useTranslation();

  if (!reasons || reasons.length === 0) return null;

  const uniqueValid: ReasonKey[] = [];
  for (const reason of reasons) {
    if (isReasonKey(reason) && !uniqueValid.includes(reason)) {
      uniqueValid.push(reason);
    }
  }
  if (uniqueValid.length === 0) return null;

  const allLabels = uniqueValid.map(reason => t(REASON_KEYS[reason]));
  const visible = uniqueValid.slice(0, MAX_VISIBLE_BADGES);
  const overflowCount = uniqueValid.length - visible.length;
  const summary = t("phototile.matchReasonLabel", { reasons: allLabels.join(", ") });

  return (
    <span className={classes.group} role="group" aria-label={summary} title={summary} data-testid="match-reason-badges">
      {visible.map(reason => (
        <span key={reason} className={classes.pill}>
          {t(REASON_KEYS[reason])}
        </span>
      ))}
      {overflowCount > 0 && <span className={classes.pill}>+{overflowCount}</span>}
    </span>
  );
}
