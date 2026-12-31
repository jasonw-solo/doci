// Command verify-vendor keeps web/vendor, vendor.lock.json and the import
// maps in web/index.html in agreement, and reports the vendored sizes.
//
// Usage:
//
//	go run ./tools/verify-vendor -write          # rewrite the import maps
//	go run ./tools/verify-vendor -check=importmap
//	go run ./tools/verify-vendor -check=firstpaint
//	go run ./tools/verify-vendor -check=colors
//	go run ./tools/verify-vendor -verify          # check files on disk (build gate)
//	go run ./tools/verify-vendor -report
//	go run ./tools/verify-vendor -notices
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

const (
	lockPath   = "tools/fetch-vendor/vendor.lock.json"
	indexPath  = "web/index.html"
	startBegin = "<!-- IMPORTMAP:STARTUP:BEGIN -->"
	startEnd   = "<!-- IMPORTMAP:STARTUP:END -->"
	prevBegin  = "<!-- IMPORTMAP:PREVIEW:BEGIN -->"
	prevEnd    = "<!-- IMPORTMAP:PREVIEW:END -->"
)

// entry mirrors fetch-vendor's lock entry.
type entry struct {
	Group      string   `json:"group"`
	Name       string   `json:"name"`
	Version    string   `json:"version"`
	SourceURL  string   `json:"sourceURL"`
	TargetPath string   `json:"targetPath"`
	Bytes      int64    `json:"bytes"`
	SHA256     string   `json:"sha256"`
	License    string   `json:"license"`
	Specifiers []string `json:"specifiers,omitempty"`
}

func main() {
	write := flag.Bool("write", false, "rewrite the import maps in web/index.html")
	check := flag.String("check", "", "importmap|firstpaint|colors")
	verify := flag.Bool("verify", false, "check every vendored file on disk against the lock and import maps")
	report := flag.Bool("report", false, "print the vendored size report")
	notices := flag.Bool("notices", false, "write installer/THIRD-PARTY-NOTICES.md from the lock")
	flag.Parse()

	entries, err := loadLock()
	if err != nil {
		fail(err)
	}

	switch {
	case *write:
		must(writeMaps(entries))
		fmt.Println("import maps written")
	case *verify:
		must(verifyVendor(entries))
		fmt.Printf("vendor ok: %d locked files on disk, every import map entry resolves\n", len(entries))
	case *report:
		must(reportSizes(entries))
	case *notices:
		must(writeNotices(entries))
		fmt.Println("notices written")
	case *check == "importmap":
		must(checkImportMap(entries))
		fmt.Println("import map ok")
	case *check == "firstpaint":
		must(checkFirstPaint())
		fmt.Println("first paint ok")
	case *check == "colors":
		must(checkColors())
		fmt.Println("colors ok")
	default:
		fmt.Fprintln(os.Stderr, "use -write, -verify, -check=importmap, -check=firstpaint, -check=colors, -report or -notices")
		os.Exit(2)
	}
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "verify-vendor:", err)
	os.Exit(1)
}

func must(err error) {
	if err != nil {
		fail(err)
	}
}

func loadLock() ([]entry, error) {
	body, err := os.ReadFile(lockPath)
	if err != nil {
		return nil, err
	}
	var doc struct {
		Entries []entry `json:"entries"`
	}
	if err := json.Unmarshal(body, &doc); err != nil {
		return nil, err
	}
	return doc.Entries, nil
}

// urlOf turns a repo path under web/ into the URL the page loads it from.
func urlOf(target string) string {
	return "/" + strings.TrimPrefix(filepath.ToSlash(target), "web/")
}

// bareAliases maps a bare specifier whose package has no ES module build to
// our own shim, keyed by group.
var bareAliases = map[string]map[string]string{
	"preview": {"jszip": "/assets/js/lib/jszip-esm.js"},
}

// packageAliases maps a bare specifier the crawler cannot see (the package is
// reached through a dynamic import) to a vendored package, whose entry file
// the lock records.
var packageAliases = map[string]map[string]string{
	"preview": {"xlsx": "@stackline/xlsx"},
}

// previewPrefix is the URL prefix that every vendored preview file lives
// under; it is the scope that keeps marked@18 away from the editor's
// marked@17.
const previewPrefix = "/vendor/preview/"

// mergedMap splits the two groups into one import map: shared specifiers go
// to "imports", and a specifier the two groups pin to different files goes to
// a scope on previewPrefix. One map keeps WebView2 from having to merge two
// maps, and a bare name may be mapped only once.
func mergedMap(entries []entry) (imports map[string]string, scope map[string]string) {
	imports = buildMap(entries, "editor")
	scope = map[string]string{}
	for spec, url := range buildMap(entries, "preview") {
		if cur, taken := imports[spec]; taken && cur != url {
			scope[spec] = url
			continue
		}
		imports[spec] = url
	}
	return imports, scope
}

// buildMap maps every bare specifier of a group to its file.
func buildMap(entries []entry, group string) map[string]string {
	out := map[string]string{}
	for _, e := range entries {
		if e.Group != group {
			continue
		}
		for _, s := range e.Specifiers {
			out[s] = urlOf(e.TargetPath)
		}
	}
	for s, url := range bareAliases[group] {
		out[s] = url
	}
	for specifier, pkg := range packageAliases[group] {
		if url := entryOf(entries, pkg); url != "" {
			out[specifier] = url
		}
	}
	return out
}

// entryOf returns the URL of the vendored package's entry module, or "" when
// the package is not in the lock.
func entryOf(entries []entry, pkg string) string {
	for _, e := range entries {
		if e.Name != pkg {
			continue
		}
		for _, s := range e.Specifiers {
			if s == pkg {
				return urlOf(e.TargetPath)
			}
		}
		if strings.HasSuffix(e.TargetPath, ".mjs") || strings.HasSuffix(e.TargetPath, "/index.js") {
			return urlOf(e.TargetPath)
		}
	}
	return ""
}

// writeMaps rewrites the import map in web/index.html. The startup block
// holds the whole map; the preview block is kept as an empty marker so the
// page never ships two maps.
func writeMaps(entries []entry) error {
	body, err := os.ReadFile(indexPath)
	if err != nil {
		return err
	}
	imports, scope := mergedMap(entries)
	html, err := replaceBlock(string(body), startBegin, startEnd, mapScript(imports, scope))
	if err != nil {
		return err
	}
	html, err = replaceBlock(html, prevBegin, prevEnd, "")
	if err != nil {
		return err
	}
	return os.WriteFile(indexPath, []byte(html), 0o644)
}

// mapScript renders an import map as an inline script tag.
func mapScript(imports map[string]string, scope map[string]string) string {
	keys := make([]string, 0, len(imports))
	for k := range imports {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var b strings.Builder
	b.WriteString("<script type=\"importmap\">\n{\n  \"imports\": {\n")
	for i, k := range keys {
		comma := ","
		if i == len(keys)-1 {
			comma = ""
		}
		fmt.Fprintf(&b, "    %q: %q%s\n", k, imports[k], comma)
	}
	if len(scope) == 0 {
		b.WriteString("  }\n}\n</script>")
		return b.String()
	}
	scopeKeys := make([]string, 0, len(scope))
	for k := range scope {
		scopeKeys = append(scopeKeys, k)
	}
	sort.Strings(scopeKeys)
	fmt.Fprintf(&b, "  },\n  \"scopes\": {\n    %q: {\n", previewPrefix)
	for i, k := range scopeKeys {
		comma := ","
		if i == len(scopeKeys)-1 {
			comma = ""
		}
		fmt.Fprintf(&b, "      %q: %q%s\n", k, scope[k], comma)
	}
	b.WriteString("    }\n  }\n}\n</script>")
	return b.String()
}

// replaceBlock swaps the text between two markers.
func replaceBlock(html, begin, end, inner string) (string, error) {
	i := strings.Index(html, begin)
	j := strings.Index(html, end)
	if i < 0 || j < 0 || j < i {
		return "", fmt.Errorf("markers %q / %q not found in %s", begin, end, indexPath)
	}
	return html[:i+len(begin)] + "\n" + inner + "\n" + html[j:], nil
}

// vendorIssue is one missing or altered vendored file found by verifyVendor.
type vendorIssue struct {
	group  string
	path   string
	reason string
}

// verifyVendor is the build-time gate (R-5.7.4): it only reads local files, so
// a build never needs the network. Every lock entry must exist with the
// recorded size and SHA-256, and every bare module in the import map
// (including the KaTeX CSS and fonts through the lock) must resolve on disk.
func verifyVendor(entries []entry) error {
	var issues []vendorIssue
	seen := map[string]bool{}
	add := func(group, target, reason string) {
		key := group + "|" + target
		if seen[key] {
			return
		}
		seen[key] = true
		issues = append(issues, vendorIssue{group: group, path: target, reason: reason})
	}

	for _, e := range entries {
		body, err := os.ReadFile(filepath.FromSlash(e.TargetPath))
		if err != nil {
			if os.IsNotExist(err) {
				add(e.Group, e.TargetPath, "文件不存在")
			} else {
				add(e.Group, e.TargetPath, err.Error())
			}
			continue
		}
		if int64(len(body)) != e.Bytes {
			add(e.Group, e.TargetPath, fmt.Sprintf("字节数 %d 与 lock 记录 %d 不符", len(body), e.Bytes))
			continue
		}
		sum := sha256.Sum256(body)
		if got := hex.EncodeToString(sum[:]); got != e.SHA256 {
			add(e.Group, e.TargetPath, "SHA-256 与 lock 记录不符")
		}
	}

	checkMap := func(group string, m map[string]string) {
		specs := make([]string, 0, len(m))
		for spec := range m {
			specs = append(specs, spec)
		}
		sort.Strings(specs)
		for _, spec := range specs {
			url := m[spec]
			if !strings.HasPrefix(url, "/") {
				add(group, url, fmt.Sprintf("import map 的 %q 不是本地地址", spec))
				continue
			}
			target := "web/" + strings.TrimPrefix(url, "/")
			if _, err := os.Stat(filepath.FromSlash(target)); err != nil {
				reason := fmt.Sprintf("import map 声明的裸模块 %q 无法解析", spec)
				if strings.HasPrefix(target, "web/assets/") {
					reason += "（仓库自带 shim，请从版本控制恢复）"
				}
				add(group, target, reason)
			}
		}
	}
	checkMap("editor", buildMap(entries, "editor"))
	checkMap("preview", buildMap(entries, "preview"))

	if len(issues) == 0 {
		return nil
	}
	sort.Slice(issues, func(i, j int) bool {
		if issues[i].path == issues[j].path {
			return issues[i].group < issues[j].group
		}
		return issues[i].path < issues[j].path
	})
	var b strings.Builder
	fmt.Fprintf(&b, "vendor 校验失败：%d 个缺失或损坏的文件：", len(issues))
	for _, it := range issues {
		fmt.Fprintf(&b, "\n  [%s] %s: %s", it.group, it.path, it.reason)
	}
	groupOrder := []string{"bootstrap", "editor", "katex", "preview"}
	groups := map[string]bool{}
	for _, it := range issues {
		groups[it.group] = true
	}
	b.WriteString("\n请运行以下命令获取缺失文件（同组可合并）：")
	for _, g := range groupOrder {
		if groups[g] {
			fmt.Fprintf(&b, "\n  go run ./tools/fetch-vendor -group=%s", g)
		}
	}
	for g := range groups {
		known := false
		for _, k := range groupOrder {
			if g == k {
				known = true
				break
			}
		}
		if !known {
			fmt.Fprintf(&b, "\n  go run ./tools/fetch-vendor -group=%s", g)
		}
	}
	b.WriteString("\n  go run ./tools/fetch-vendor -group=all")
	return errors.New(b.String())
}

// checkImportMap verifies that every mapped specifier points at a file on
// disk and that the page's single import map matches the lock.
func checkImportMap(entries []entry) error {
	var problems []string
	body, err := os.ReadFile(indexPath)
	if err != nil {
		return err
	}
	html := string(body)
	if n := strings.Count(html, `type="importmap"`); n != 1 {
		problems = append(problems, fmt.Sprintf("%s: expected 1 import map, found %d", indexPath, n))
	}
	for _, group := range []string{"editor", "preview"} {
		for specifier, url := range buildMap(entries, group) {
			file := filepath.Join("web", filepath.FromSlash(strings.TrimPrefix(url, "/")))
			if _, err := os.Stat(file); err != nil {
				problems = append(problems, fmt.Sprintf("%s: %s: %v", group, specifier, err))
			}
			needle := fmt.Sprintf("%q: %q", specifier, url)
			if !strings.Contains(html, needle) {
				problems = append(problems, fmt.Sprintf("%s: %s missing from %s", group, specifier, indexPath))
			}
		}
	}
	if len(problems) > 0 {
		sort.Strings(problems)
		return errors.New(strings.Join(problems, "\n"))
	}
	return nil
}

// checkFirstPaint verifies the startup page loads no preview file. A preview
// entry in the import map is a declaration, not a load, so the map block is
// excluded; every other mention would be a script src or an import.
func checkFirstPaint() error {
	for _, file := range []string{indexPath, "web/assets/js/shell.js"} {
		body, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		text := string(body)
		if file == indexPath {
			text, err = stripBlock(text, startBegin, startEnd)
			if err != nil {
				return err
			}
		}
		for _, needle := range []string{"preview-", "/vendor/preview", "ofv"} {
			if strings.Contains(text, needle) {
				return fmt.Errorf("%s loads %q; the preview must load on first use", file, needle)
			}
		}
	}
	return nil
}

// stripBlock removes the text between two markers, markers included.
func stripBlock(html, begin, end string) (string, error) {
	i := strings.Index(html, begin)
	j := strings.Index(html, end)
	if i < 0 || j < 0 || j < i {
		return "", fmt.Errorf("markers %q / %q not found in %s", begin, end, indexPath)
	}
	return html[:i] + html[j+len(end):], nil
}

// colorLiteral matches a hard-coded color: hex (#rgb/#rgba/#rrggbb/#rrggbbaa)
// or an rgb()/rgba()/hsl()/hsla() function. ID selectors do not match because
// the hex run ends at a non-word character and the letters must all be hex.
var colorLiteral = regexp.MustCompile(`(?i)#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b|\b(?:rgba?|hsla?)\(`)

// checkColors verifies that colors live only in skins.css. Every other page
// style, the HTML and non-fixture scripts must reference skin variables instead
// (R-5.6.5, R-5.6.13 b, design §2.4.6).
func checkColors() error {
	var problems []string
	scan := func(file string) error {
		body, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		for i, line := range strings.Split(string(body), "\n") {
			if m := colorLiteral.FindString(line); m != "" {
				problems = append(problems, fmt.Sprintf("%s:%d: %s", file, i+1, m))
			}
		}
		return nil
	}

	css, err := filepath.Glob(filepath.Join("web", "assets", "css", "*.css"))
	if err != nil {
		return err
	}
	for _, file := range css {
		if filepath.Base(file) == "skins.css" {
			continue
		}
		if err := scan(file); err != nil {
			return err
		}
	}
	if err := scan(indexPath); err != nil {
		return err
	}
	jsDir := filepath.Join("web", "assets", "js")
	if err := filepath.WalkDir(jsDir, func(file string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			// dev holds smoke fixtures (e.g. a red font sample), not UI.
			if d.Name() == "dev" {
				return filepath.SkipDir
			}
			return nil
		}
		if strings.EqualFold(filepath.Ext(file), ".js") {
			return scan(file)
		}
		return nil
	}); err != nil {
		return err
	}
	if len(problems) > 0 {
		sort.Strings(problems)
		return errors.New(strings.Join(problems, "\n"))
	}
	return nil
}

// reportSizes prints the vendored size per budget group. Going over budget is
// reported prominently but does not fail the build (spec 5.7.3 exception 2).
func reportSizes(entries []entry) error {
	groups := map[string]int64{}
	var total int64
	for _, e := range entries {
		groups[e.Group] += e.Bytes
		total += e.Bytes
	}
	// The preview group carries pdf.js's cmaps (168 files) and standard_fonts
	// (14 files): both are required for an offline PDF, and the original 6 MiB
	// estimate predated that discovery. TOTAL is unchanged.
	budget := map[string]int64{
		"bootstrap": 500 * 1024,
		"editor":    2500 * 1024,
		"katex":     2 * 1024 * 1024,
		"preview":   8 * 1024 * 1024,
		"TOTAL":     15 * 1024 * 1024,
	}
	groups["TOTAL"] = total
	names := make([]string, 0, len(groups))
	for g := range groups {
		names = append(names, g)
	}
	sort.Strings(names)
	fmt.Printf("%-10s %10s %10s %s\n", "group", "bytes", "budget", "status")
	var over []string
	for _, g := range names {
		status := "ok"
		if b, ok := budget[g]; ok && groups[g] > b {
			status = "OVER"
			over = append(over, g)
		}
		fmt.Printf("%-10s %10d %10d %s\n", g, groups[g], budget[g], status)
	}
	if len(over) > 0 {
		fmt.Printf("!! 超预算：%s（构建继续，仅报告，spec 5.7.3 异常 2）\n", strings.Join(over, ", "))
	}
	return nil
}

// looseLicenses are the licence families doci may ship. A component whose
// licence is none of them stops the build instead of being bundled silently.
var looseLicenses = []string{"MIT", "Apache-2.0", "BSD", "Zlib", "ISC"}

// isLoose reports whether a licence expression is one doci accepts:
// "A OR B" passes when either side does, "A AND B" only when both do.
func isLoose(expr string) bool {
	if strings.Contains(expr, " AND ") {
		for _, part := range strings.Split(expr, " AND ") {
			if !isLooseTerm(part) {
				return false
			}
		}
		return true
	}
	for _, part := range strings.Split(expr, " OR ") {
		if isLooseTerm(part) {
			return true
		}
	}
	return false
}

// isLooseTerm reports whether one licence identifier is a loose licence.
func isLooseTerm(term string) bool {
	term = strings.Trim(term, "() ")
	for _, l := range looseLicenses {
		if term == l || strings.HasPrefix(term, l+"-") {
			return true
		}
	}
	return false
}

// writeNotices writes installer/THIRD-PARTY-NOTICES.md from the lock, so the
// notices cannot drift from what is actually vendored. Each component lists
// its name, version, licence, total size, file count and source URL (the
// directory prefix of the lock's sourceURL entries).
func writeNotices(entries []entry) error {
	type pkg struct {
		name, version, license string
		bytes                  int64
		files                  int
		sources                map[string]bool
	}
	byKey := map[string]*pkg{}
	var keys []string
	for _, e := range entries {
		if !isLoose(e.License) {
			return fmt.Errorf("%s@%s: licence %q is not one doci may redistribute", e.Name, e.Version, e.License)
		}
		key := e.Name + "@" + e.Version
		p := byKey[key]
		if p == nil {
			p = &pkg{
				name: e.Name, version: e.Version, license: e.License,
				sources: map[string]bool{},
			}
			byKey[key] = p
			keys = append(keys, key)
		}
		p.bytes += e.Bytes
		p.files++
		base := e.SourceURL
		if i := strings.Index(base, "/"+e.Name+"@"+e.Version+"/"); i >= 0 {
			base = base[:i+len("/"+e.Name+"@"+e.Version+"/")]
		}
		if base != "" {
			p.sources[base] = true
		}
	}
	pkgs := make([]*pkg, 0, len(keys))
	var total int64
	for _, k := range keys {
		pkgs = append(pkgs, byKey[k])
		total += byKey[k].bytes
	}
	sort.Slice(pkgs, func(i, j int) bool {
		return pkgs[i].name+pkgs[i].version < pkgs[j].name+pkgs[j].version
	})

	var b strings.Builder
	b.WriteString("# 第三方组件许可清单\n\n")
	b.WriteString("本文件由 `go run ./tools/verify-vendor -notices` 依据 ")
	b.WriteString("`tools/fetch-vendor/vendor.lock.json` 生成，请勿手工编辑。\n\n")
	fmt.Fprintf(&b, "共 %d 个组件、%d 个文件、合计 %.1f KB，均随 doci 原样分发（未修改源码）。\n\n",
		len(pkgs), len(entries), float64(total)/1024)
	b.WriteString("| 组件 | 版本 | 许可 | 体积（KB） | 文件数 | 来源 URL |\n|---|---|---|---|---|---|\n")
	for _, p := range pkgs {
		srcs := make([]string, 0, len(p.sources))
		for s := range p.sources {
			srcs = append(srcs, s)
		}
		sort.Strings(srcs)
		fmt.Fprintf(&b, "| %s | %s | %s | %.1f | %d | %s |\n",
			p.name, p.version, p.license, float64(p.bytes)/1024, p.files, strings.Join(srcs, "<br>"))
	}
	b.WriteString("\n## 说明\n\n")
	b.WriteString("- 来源 URL 为 `vendor.lock.json` 各文件 `sourceURL` 的共同目录前缀（`https://cdn.jsdelivr.net/npm/<组件>@<版本>/`），完整源码可在该地址取得。\n")
	b.WriteString("- 体积由 lock 中各文件 `bytes` 汇总，文件数为该组件在 `web/vendor/` 下入库的文件数。\n")
	b.WriteString("- 双许可或多许可组件按宽松分支使用：`MPL-2.0 OR Apache-2.0` 取 Apache-2.0，")
	b.WriteString("`MIT OR GPL-3.0-or-later` 取 MIT，`MIT AND Zlib` 同时满足 MIT 与 Zlib。\n")
	b.WriteString("- 组件均以未修改的 ESM/UMD 产物入库，保留其原有版权声明。\n")

	if err := os.MkdirAll("installer", 0o755); err != nil {
		return err
	}
	return os.WriteFile("installer/THIRD-PARTY-NOTICES.md", []byte(b.String()), 0o644)
}
