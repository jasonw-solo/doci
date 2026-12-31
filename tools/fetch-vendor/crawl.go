package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path"
	"regexp"
	"slices"
	"strings"
)

// editorRoots are the packages the editor starts from; crawl follows their
// static imports to every file the editor needs. @tiptap/pm has no root
// entry: it is reached through its subpaths (e.g. @tiptap/pm/state).
var editorRoots = []struct{ name, version string }{
	{"@tiptap/core", "3.35.3"},
	{"@tiptap/starter-kit", "3.35.3"},
	{"@tiptap/markdown", "3.35.3"},
	// 表格用于 M2-T7 的 Excel 粘贴：行列与 colspan/rowspan 都要保留。
	{"@tiptap/extension-table", "3.35.3"},
	// 图片是受支持子集（R-5.2.3 第 3 条）里 StarterKit 没有的那一项。
	{"@tiptap/extension-image", "3.35.3"},
}

// previewRoots are the packages the preview host starts from. Dynamic
// imports are not followed, so the optional format packages (docx, pptx,
// cad, video) never enter the bundle.
var previewRoots = []struct{ name, version string }{
	{"@open-file-viewer/core", "1.0.0"},
	{"pdfjs-dist", "4.10.38"},
	{"marked", "18.0.0"},
	{"dompurify", "3.5.2"},

	{"@stackline/xlsx", "1.0.6"},
}

func editorSpecs() ([]spec, error) {
	return crawl("editor", editorRoots)
}

func previewSpecs() ([]spec, error) {
	base, err := crawl("preview", previewRoots)
	if err != nil {
		return nil, err
	}
	// Files the module graph cannot reach: the PDF worker is loaded by URL at
	// run time and the viewer's stylesheet is imported by our own CSS entry.
	// cmaps (CJK PDF encodings) are deliberately deferred — see m0 report R-1.
	extra := []spec{
		{Group: "preview", Name: "pdfjs-dist", Version: "4.10.38", File: "build/pdf.worker.min.mjs"},
		{Group: "preview", Name: "@open-file-viewer/core", Version: "1.0.0", File: "dist/style.css"},
		// jszip ships only a UMD build, so it gets no bare specifier here:
		// web/assets/js/lib/jszip-esm.js re-exports window.JSZip instead.
		{Group: "preview", Name: "jszip", Version: "3.10.1", File: "dist/jszip.min.js"},
	}
	// pdf.js reaches for jsdelivr whenever workerSrc, cMapUrl or
	// standardFontDataUrl is unset, so both data directories must be local for
	// the app to render a PDF offline.
	for _, dir := range []struct {
		dir  string
		keep []string
	}{
		{"cmaps", []string{".bcmap"}},
		{"standard_fonts", []string{".pfb", ".ttf"}},
	} {
		s, err := dirSpecs("preview", "pdfjs-dist", "4.10.38", dir.dir, dir.keep...)
		if err != nil {
			return nil, err
		}
		extra = append(extra, s...)
	}
	extra, err = resolve(extra)
	if err != nil {
		return nil, err
	}
	return append(base, extra...), nil
}

// dirSpecs lists one directory of a package through the jsdelivr data API and
// returns a spec per file whose extension is in keep. It exists for data
// directories a module graph cannot reach, such as pdf.js cmaps.
func dirSpecs(group, name, version, dir string, keep ...string) ([]spec, error) {
	u := "https://data.jsdelivr.com/v1/packages/npm/" + name + "@" + version + "?structure=flat"
	body, err := get(u)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", u, err)
	}
	var doc struct {
		Files []struct {
			Name string `json:"name"`
		} `json:"files"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		return nil, fmt.Errorf("%s: %w", u, err)
	}
	prefix := "/" + strings.Trim(dir, "/") + "/"
	var out []spec
	for _, f := range doc.Files {
		if !strings.HasPrefix(f.Name, prefix) {
			continue
		}
		ext := path.Ext(f.Name)
		if !slices.Contains(keep, ext) {
			continue
		}
		out = append(out, spec{Group: group, Name: name, Version: version, File: strings.TrimPrefix(f.Name, "/")})
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("%s: %s@%s has no files under %q", u, name, version, dir)
	}
	return out, nil
}

// crawl walks the static import graph of the root packages and returns every
// file it reaches.
func crawl(group string, roots []struct{ name, version string }) ([]spec, error) {
	c := &crawler{
		group:  group,
		index:  map[string]int{},
		metas:  map[string]*fullMeta{},
		pinned: map[string]string{},
	}
	for _, r := range roots {
		// A root pin wins over any range another package declares, so a
		// package reached from two places keeps a single copy on disk.
		c.pinned[r.name] = r.version
	}
	for _, r := range roots {
		if err := c.addPackage(r.name, r.version); err != nil {
			return nil, err
		}
	}
	return c.out, nil
}

type crawler struct {
	group  string
	index  map[string]int // pkg@version/file -> c.out index
	metas  map[string]*fullMeta
	pinned map[string]string
	out    []spec
}

// fullMeta is the npm package metadata reduced to what module resolution needs.
type fullMeta struct {
	Name                 string                     `json:"name"`
	Version              string                     `json:"version"`
	License              json.RawMessage            `json:"license"`
	Type                 string                     `json:"type"`
	Module               string                     `json:"module"`
	Main                 string                     `json:"main"`
	Jsdelivr             string                     `json:"jsdelivr"`
	Unpkg                string                     `json:"unpkg"`
	Exports              map[string]json.RawMessage `json:"exports"`
	Dependencies         map[string]string          `json:"dependencies"`
	PeerDependencies     map[string]string          `json:"peerDependencies"`
	OptionalDependencies map[string]string          `json:"optionalDependencies"`
}

// rangeFor returns the version range this package declares for name.
func (m *fullMeta) rangeFor(name string) string {
	for _, deps := range []map[string]string{m.Dependencies, m.PeerDependencies, m.OptionalDependencies} {
		if v, ok := deps[name]; ok {
			return v
		}
	}
	return ""
}

// metaFor fetches and caches a package's npm metadata.
func (c *crawler) metaFor(name, version string) (*fullMeta, error) {
	key := name + "@" + version
	if m, ok := c.metas[key]; ok {
		return m, nil
	}
	url := mirror + name + "@" + version + "/" + pkgFile
	body, err := get(url)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", url, err)
	}
	var m fullMeta
	if err := json.Unmarshal(body, &m); err != nil {
		return nil, fmt.Errorf("%s: %w", url, err)
	}
	if m.Version == "" {
		m.Version = version
	}
	c.metas[key] = &m
	return &m, nil
}

// entry returns the package's ESM entry file.
func (m *fullMeta) entry() (string, error) {
	if dot, ok := m.Exports["."]; ok {
		if s := exportTarget(dot); s != "" {
			return strings.TrimPrefix(s, "./"), nil
		}
	}
	for _, cand := range []string{m.Module, m.Jsdelivr, m.Unpkg} {
		if cand != "" {
			return strings.TrimPrefix(cand, "./"), nil
		}
	}
	if m.Main != "" && (m.Type == "module" || strings.HasSuffix(m.Main, ".mjs")) {
		return strings.TrimPrefix(m.Main, "./"), nil
	}
	return "", fmt.Errorf("package %s has no ESM entry (main=%q type=%q)", m.Name, m.Main, m.Type)
}

// subpathEntry returns the file an exports subpath names, e.g.
// "@tiptap/pm/state" → exports["./state"].import.
func (m *fullMeta) subpathEntry(sub string) (string, error) {
	sub = strings.TrimPrefix(sub, "/")
	for _, key := range []string{"./" + sub, "./" + sub + "/index"} {
		if raw, ok := m.Exports[key]; ok {
			if t := exportTarget(raw); t != "" {
				return strings.TrimPrefix(t, "./"), nil
			}
		}
	}
	return "", fmt.Errorf("package %s has no export %q", m.Name, sub)
}

// exportTarget reads an exports["."] value: a string, or an object whose
// import/default member names a file.
func exportTarget(raw json.RawMessage) string {
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return s
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil {
		return ""
	}
	for _, k := range []string{"import", "module", "default"} {
		if v, ok := obj[k]; ok {
			if t := exportTarget(v); t != "" {
				return t
			}
		}
	}
	return ""
}

// addPackage queues a package's entry file.
func (c *crawler) addPackage(name, version string) error {
	m, err := c.metaFor(name, version)
	if err != nil {
		return err
	}
	file, err := m.entry()
	if err != nil {
		return err
	}
	c.rootSpecifier(c.addFile(m, file), name)
	return nil
}

// addFile records a file, queues the files its static imports name and
// returns the file's index in c.out.
func (c *crawler) addFile(m *fullMeta, file string) int {
	key := m.Name + "@" + m.Version + "/" + file
	if idx, ok := c.index[key]; ok {
		return idx
	}
	s := spec{Group: c.group, Name: m.Name, Version: m.Version, File: file, License: licenseName(m.License)}
	c.out = append(c.out, s)
	idx := len(c.out) - 1
	c.index[key] = idx

	url := mirror + m.Name + "@" + m.Version + "/" + file
	body, err := get(url)
	if err != nil {
		// A failed read surfaces when fetchAll downloads the same file.
		return idx
	}
	for _, specifier := range importSpecifiers(string(body)) {
		if err := c.follow(m, file, specifier); err != nil {
			// Report instead of failing: an unresolvable bare name is exactly
			// the kind of gap the lock file must make visible.
			fmt.Fprintf(os.Stderr, "  skip %s (from %s@%s/%s): %v\n", specifier, m.Name, m.Version, file, err)
			continue
		}
	}
	return idx
}

// follow queues one import specifier: a relative path or a bare package.
func (c *crawler) follow(from *fullMeta, fromFile, specifier string) error {
	if strings.HasPrefix(specifier, ".") {
		target := path.Join(path.Dir(fromFile), specifier)
		c.addFile(from, target)
		return nil
	}
	name, sub := splitSpecifier(specifier)
	if name == "" {
		return fmt.Errorf("bad specifier %q", specifier)
	}
	version := c.versionFor(name, from)
	if version == "" {
		return fmt.Errorf("unknown version for %q", name)
	}
	m, err := c.metaFor(name, version)
	if err != nil {
		return err
	}
	if sub != "" {
		file, err := m.subpathEntry(sub)
		if err != nil {
			return err
		}
		c.note(c.addFile(m, file), specifier)
		return nil
	}
	file, err := m.entry()
	if err != nil {
		return err
	}
	c.note(c.addFile(m, file), specifier)
	return nil
}

// note records the bare name a file answers, for the generated import map.
func (c *crawler) note(idx int, specifier string) {
	// A relative import of a bare name is not a bare name: skip "./x".
	if strings.HasPrefix(specifier, ".") {
		return
	}
	for _, s := range c.out[idx].Specifiers {
		if s == specifier {
			return
		}
	}
	c.out[idx].Specifiers = append(c.out[idx].Specifiers, specifier)
}

// rootSpecifier records the package root name, so a bare "import x from
// \"pkg\"" maps to the package entry.
func (c *crawler) rootSpecifier(idx int, name string) {
	c.note(idx, name)
}

// versionFor picks the version to use for a bare import: the one the
// importing package declares, else the latest release.
func (c *crawler) versionFor(name string, from *fullMeta) string {
	if v, ok := c.pinned[name]; ok {
		return v
	}
	if r := from.rangeFor(name); r != "" {
		if m, err := c.metaFor(name, r); err == nil {
			return m.Version
		}
	}
	// jsdelivr resolves an explicit range; "latest" covers undeclared peers.
	if m, err := c.metaFor(name, "latest"); err == nil {
		return m.Version
	}
	return ""
}

// splitSpecifier splits "@scope/pkg/sub" into "@scope/pkg" and "sub".
func splitSpecifier(s string) (name, sub string) {
	parts := strings.Split(s, "/")
	if strings.HasPrefix(s, "@") {
		if len(parts) < 2 {
			return "", ""
		}
		return parts[0] + "/" + parts[1], strings.Join(parts[2:], "/")
	}
	return parts[0], strings.Join(parts[1:], "/")
}

var importRe = regexp.MustCompile(`(?:from\s*|import\s*)["']([^"']+)["']`)

// moduleNameRe accepts "./x", "../x" and bare specifiers like "pkg",
// "@scope/pkg/sub". Anything else is a string literal the regex caught by
// accident, e.g. prose or source-map text inside a bundled file.
var moduleNameRe = regexp.MustCompile(`^(?:\.{1,2}/[\w./-]+|(?:@[\w.-]+/)?[\w.-]+(?:/[\w.-]+)*)$`)

// importSpecifiers returns the static module specifiers a file imports. It
// ignores dynamic import() calls, which load optional formats on demand.
func importSpecifiers(src string) []string {
	var out []string
	seen := map[string]bool{}
	for _, m := range importRe.FindAllStringSubmatch(src, -1) {
		s := m[1]
		if seen[s] || len(s) > 200 || !moduleNameRe.MatchString(s) {
			continue
		}
		seen[s] = true
		out = append(out, s)
	}
	return out
}
