export type FolderBreadcrumb = Readonly<{
  label: string;
  path: string;
}>;

function isWindowsPath(path: string): boolean {
  return /^(?:[A-Za-z]:(?:[\\/]|$)|\\\\)/.test(path) || (path.includes("\\") && !path.startsWith("/"));
}

function normalizeForCompare(path: string, win: boolean): string {
  const unified = win ? path.replace(/\//g, "\\") : path.replace(/\\/g, "/");
  const trimmed = unified.replace(/[\\/]+$/, "");
  if (win && /^[A-Za-z]:$/.test(trimmed)) {
    return `${trimmed.toLowerCase()}\\`;
  }
  return win ? trimmed.toLowerCase() : trimmed || "/";
}

function trimTrailingSeps(path: string, win: boolean): string {
  if (win && /^[A-Za-z]:[\\/]*$/.test(path)) {
    return `${path.slice(0, 2)}\\`;
  }
  if (!win && /^\/+$/.test(path)) {
    return "/";
  }
  return path.replace(/[\\/]+$/, "");
}

function isWithinRoot(pathNorm: string, rootNorm: string, sep: string): boolean {
  if (pathNorm === rootNorm) return true;
  const prefix = rootNorm.endsWith(sep) ? rootNorm : `${rootNorm}${sep}`;
  return pathNorm.startsWith(prefix);
}

/**
 * Builds clickable breadcrumb segments for a folder path, starting from the
 * longest matching library root when available. Handles Windows drive/UNC paths
 * and POSIX paths cleanly.
 */
export function buildFolderBreadcrumbs(folderPath: string, libraryRoots?: readonly string[]): FolderBreadcrumb[] {
  const raw = folderPath.trim();
  if (!raw) return [];

  const win = isWindowsPath(raw);
  const sep = win ? "\\" : "/";
  const cleanPath = trimTrailingSeps(win ? raw.replace(/\//g, "\\") : raw, win);
  const pathNorm = normalizeForCompare(cleanPath, win);

  let matchedRoot: string | undefined;
  let matchedRootNorm = "";
  for (const root of libraryRoots ?? []) {
    const cleanRoot = trimTrailingSeps(win ? root.replace(/\//g, "\\") : root, win);
    const rootNorm = normalizeForCompare(cleanRoot, win);
    if (isWithinRoot(pathNorm, rootNorm, sep) && rootNorm.length > matchedRootNorm.length) {
      matchedRoot = cleanRoot;
      matchedRootNorm = rootNorm;
    }
  }

  if (matchedRoot) {
    const crumbs: FolderBreadcrumb[] = [
      {
        label: matchedRoot,
        path: matchedRoot,
      },
    ];
    if (pathNorm === matchedRootNorm) {
      return crumbs;
    }
    const prefixLen = matchedRoot.endsWith(sep) ? matchedRoot.length : matchedRoot.length + 1;
    const remainder = cleanPath.slice(prefixLen);
    const parts = remainder.split(/[\\/]+/).filter(Boolean);
    let acc = matchedRoot;
    for (const part of parts) {
      acc = acc.endsWith(sep) ? `${acc}${part}` : `${acc}${sep}${part}`;
      crumbs.push({ label: part, path: acc });
    }
    return crumbs;
  }

  // Fallback without matching root: split drive/UNC/POSIX root + segments
  if (win && /^[A-Za-z]:\\/.test(cleanPath)) {
    const drive = cleanPath.slice(0, 3);
    const parts = cleanPath
      .slice(3)
      .split(/[\\/]+/)
      .filter(Boolean);
    const crumbs: FolderBreadcrumb[] = [{ label: drive, path: drive }];
    let acc = drive;
    for (const part of parts) {
      acc = acc.endsWith("\\") ? `${acc}${part}` : `${acc}\\${part}`;
      crumbs.push({ label: part, path: acc });
    }
    return crumbs;
  }

  const parts = cleanPath.split(/[\\/]+/).filter(Boolean);
  const crumbs: FolderBreadcrumb[] = [];
  let acc = cleanPath.startsWith("/") ? "/" : "";
  for (const part of parts) {
    acc = acc === "/" ? `/${part}` : acc ? `${acc}${sep}${part}` : part;
    crumbs.push({ label: part, path: acc });
  }
  return crumbs;
}
