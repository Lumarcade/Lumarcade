import type { MediaType } from "@librephotos/api-client";

type Kind = "time" | "location" | "media" | "ocr" | "person" | "keyword";
type Condition = { kind: Kind; label: string };
type Fields = {
  taken_after?: string;
  taken_before?: string;
  location_text?: string;
  ocr_text?: string;
  person_text?: string;
};

function day(d: Date) {
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}
const seasons = ["春", "夏", "秋", "冬"];
function dates(label: string, now: Date) {
  const y = now.getFullYear(),
    m = now.getMonth();
  if (/周|天内|week|7天/i.test(label))
    return { taken_after: day(new Date(y, m, now.getDate() - 6)), taken_before: day(now) };
  if (/月|month/i.test(label)) return { taken_after: day(new Date(y, m - 1, 1)), taken_before: day(new Date(y, m, 0)) };
  const year = Number(label.match(/\d{4}/)?.[0]) || y - (/去年|last/i.test(label) ? 1 : label.includes("前年") ? 2 : 0);
  const season = seasons.findIndex(
    (s, i) => label.includes(s) || label.toLowerCase().includes(["spring", "summer", "autumn", "winter"][i] ?? "")
  );
  const start = season < 0 ? 0 : 2 + season * 3;
  return {
    taken_after: day(new Date(year, start, 1)),
    taken_before: day(new Date(year, start + (season < 0 ? 12 : 3), 0)),
  };
}

export function naturalSearch(raw: string, removed: readonly string[] = [], now = new Date()) {
  const conditions: Condition[] = [];
  const fields: Fields = {};
  let media: MediaType | undefined;
  const plain: { conditions: Condition[]; fields: Fields; term: string; media: MediaType | undefined } = {
    conditions: [],
    fields: {},
    term: raw,
    media: undefined,
  };
  if (removed.includes("all") || raw.length > 100 || /[./\\_"“”]|[a-z]:[\\/]/i.test(raw)) return plain;
  let rest = raw.trim();
  function add(kind: Kind, label: string) {
    if (removed.includes(kind)) return false;
    conditions.push({ kind, label });
    return true;
  }
  const time = rest.match(
    /最近(?:一周|7天)|过去一周|上个?月|(?:去年|今年|前年|(?:19|20)\d{2}\s*年)\s*(?:[春夏秋冬][天季]?)?|\blast (?:month|week|year|spring|summer|autumn|winter)\b|\b(?:spring|summer|autumn|winter) (?:19|20)\d{2}\b/i
  )?.[0];
  if (time) {
    rest = rest.replace(time, " ");
    if (add("time", time.trim())) Object.assign(fields, dates(time, now));
  }
  const type = rest.match(/截图|截屏|视频|照片|相片|文档|\b(?:screenshots?|videos?|photos?|documents?)\b/i)?.[0];
  if (type) {
    rest = rest.replace(type, " ");
    if (add("media", type))
      media = /截图|截屏|screen/i.test(type)
        ? "screenshots"
        : /视频|video/i.test(type)
          ? "videos"
          : /文档|document/i.test(type)
            ? "documents"
            : "photos";
  }
  if (!time && !type) return plain;
  const place = rest.match(
    /(?:在|地点[：:]?)([\p{Script=Han}]{2,15}?)(?=拍|的|带|有|\s|$)|\bin\s+([a-z ]+?)(?=\s+with\b|$)|(上海|北京|广州|深圳|杭州|成都|南京|重庆|武汉|西安|苏州|厦门)/iu
  );
  if (place) {
    const name = (place[1] || place[2] || place[3])?.trim();
    if (name && add("location", name)) fields.location_text = name;
    rest = rest.replace(place[0], " ");
  }
  const person = rest.match(
    /(?:人物[：:]?|和|跟|与|含有(?!.*文字)|(?<!带)有(?!.*文字))([\p{Script=Han}]{1,10}?)(?=一起|拍|的|\s|$)|\bof\s+([a-z ]+)/iu
  );
  if (person) {
    const name = (person[1] || person[2])?.trim();
    if (name && add("person", name)) fields.person_text = name;
    rest = rest.replace(person[0], " ");
  }
  const clean = rest
    .trim()
    .replace(/^的/, "")
    .replace(/一起|拍摄?的|拍摄?(?=\s|$)|的(?=\s|$)|\b(?:taken|from)\b/gi, " ")
    .trim();
  const ocr = clean.match(/^(?:带有?|含有?|包含)?(.+?)(?:文字|字样)$|^(?:文字[：:]?|ocr[：: ]+|with (?:text )?)(.+)$/i);
  const words = (ocr?.[1] || ocr?.[2] || clean).trim();
  let term = "";
  if (words) {
    if (ocr || (/截图|截屏|screen/i.test(type ?? "") && /发票|车票|机票|订单|invoice|ticket/i.test(words))) {
      if (add("ocr", words)) fields.ocr_text = words;
    } else if (add("keyword", words)) term = words;
  }
  if (
    !conditions.length ||
    (!time && !place && !person && !ocr && !removed.length && (!words || (!/的|\s/.test(raw) && !fields.ocr_text)))
  )
    return plain;
  return { conditions, fields, media, term };
}
