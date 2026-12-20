import { mediaUrl } from "../../api_client/media/mediaUrl";

export type Item = { image_hash: string; filename: string; place: string; time: string; caption: string };
export type Story = { title: string; intro: string; days: { date: string | null; items: Item[] }[] };

function escapeText(value: string) {
  return value.replace(/[\\`*_{}[\]()<>#+!|~]/g, "\\$&").replace(/\r?\n/g, "  \n");
}
export function markdown(story: Story, unknown: string) {
  const blocks = ["# " + escapeText(story.title), escapeText(story.intro)];
  for (const day of story.days) {
    blocks.push("## " + (day.date || unknown));
    for (const item of day.items)
      blocks.push(
        "- " + [item.time, item.place, item.filename, item.caption].filter(Boolean).map(escapeText).join(" · ")
      );
  }
  return blocks.filter(Boolean).join("\n\n") + "\n";
}

export function download(blob: Blob, name: string) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function thumbnail(hash: string) {
  return new Promise<HTMLImageElement | null>(resolve => {
    const image = new Image();
    image.crossOrigin = "use-credentials";
    const timer = setTimeout(() => {
      image.src = "";
      resolve(null);
    }, 5000);
    image.onload = () => {
      clearTimeout(timer);
      resolve(image);
    };
    image.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    image.src = mediaUrl.bigThumbnail(hash);
  });
}

export async function renderStory(story: Story, unknown: string, missing: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error();
  // Measure everything before allocating the full canvas or fetching images.
  const paint: Array<() => void> = [];
  const images: Array<{ hash: string; y: number }> = [];
  let y = 52;
  const label = (value: string, x: number, size: number, color: string, badge = false) => {
    const font = (size >= 32 ? "bold " : "") + size + "px sans-serif";
    ctx.font = font;
    const line = (text: string) => {
      const top = y;
      paint.push(() => {
        ctx.font = font;
        if (badge) {
          ctx.fillStyle = "#d6eee7";
          ctx.fillRect(x - 10, top - 4, ctx.measureText(text).width + 20, size + 12);
        }
        ctx.fillStyle = color;
        ctx.fillText(text, x, top);
      });
      y += size + 16;
      if (y > 11976) throw new RangeError();
    };
    if (value.length > 20000) throw new RangeError();
    for (const part of value.split("\n")) {
      let buffer = "";
      for (const char of part) {
        if (ctx.measureText(buffer + char).width > 890 - x || buffer.length >= 150) {
          line(buffer);
          buffer = "";
        }
        buffer += char;
      }
      if (buffer) line(buffer);
    }
  };
  label(story.title, 52, 48, "#173c40");
  label(story.intro, 52, 27, "#476265");
  for (const day of story.days) {
    y += 28;
    label(day.date || unknown, 52, 34, "#13766c");
    y += 12;
    for (const item of day.items) {
      const top = y;
      images.push({ hash: item.image_hash, y });
      label([item.time, item.place].filter(Boolean).join(" · "), 310, 24, "#126459", true);
      label(item.caption, 310, 28, "#183c40");
      y = Math.max(top + 200, y) + 32;
      if (y > 11976) throw new RangeError();
    }
  }
  canvas.height = y + 24;
  ctx.fillStyle = "#f7faf8";
  ctx.fillRect(0, 0, 960, canvas.height);
  ctx.textBaseline = "top";
  for (const draw of paint) draw();
  for (let i = 0; i < images.length; i += 4) {
    await Promise.all(
      images.slice(i, i + 4).map(async ({ hash, y: top }) => {
        const image = await thumbnail(hash);
        if (image && image.naturalWidth && image.naturalHeight) {
          const side = Math.min(image.naturalWidth, image.naturalHeight);
          ctx.drawImage(
            image,
            (image.naturalWidth - side) / 2,
            (image.naturalHeight - side) / 2,
            side,
            side,
            52,
            top,
            200,
            200
          );
        } else {
          ctx.fillStyle = "#e1eae9";
          ctx.fillRect(52, top, 200, 200);
          ctx.fillStyle = "#466063";
          ctx.font = "22px sans-serif";
          ctx.fillText(missing, 62, top + 88, 180);
        }
      })
    );
  }
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error())), "image/png")
  );
}
