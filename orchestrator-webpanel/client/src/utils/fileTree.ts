// "a/b.txt" names as a tree, folders first.
export interface FileLeaf { name: string; size: number }
export interface FileFolder<T extends FileLeaf> {
  /** Full path; '' for the root. */
  path: string;
  label: string;
  folders: FileFolder<T>[];
  files: T[];
  count: number;
  size: number;
}

export function buildFileTree<T extends FileLeaf>(files: T[]): FileFolder<T> {
  const folder = (path: string, label: string): FileFolder<T> => ({ path, label, folders: [], files: [], count: 0, size: 0 });
  const root = folder('', '');
  const byPath = new Map([['', root]]);
  for (const f of files) {
    let at = root;
    root.count++; root.size += f.size;
    for (const part of f.name.split('/').slice(0, -1)) {
      const path = at.path ? `${at.path}/${part}` : part;
      let next = byPath.get(path);
      if (!next) { next = folder(path, part); byPath.set(path, next); at.folders.push(next); }
      next.count++; next.size += f.size;
      at = next;
    }
    at.files.push(f);
  }
  const sort = (d: FileFolder<T>) => {
    d.folders.sort((a, b) => a.label.localeCompare(b.label));
    d.files.sort((a, b) => a.name.localeCompare(b.name));
    d.folders.forEach(sort);
  };
  sort(root);
  return root;
}

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
