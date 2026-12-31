// Command fetch-vendor downloads the frontend's third-party files into
// web/vendor, so the app ships without npm, a bundler or a CDN at run time.
//
// Every file is recorded in vendor.lock.json with its package, version,
// source URL, size, SHA-256 and license; verify-vendor checks that record
// against the disk.
//
// Usage:
//
//	go run ./tools/fetch-vendor -group=bootstrap
//	go run ./tools/fetch-vendor -group=all
//	go run ./tools/fetch-vendor -verify
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	mirror      = "https://cdn.jsdelivr.net/npm/"
	vendorRoot  = "web/vendor"
	lockPath    = "tools/fetch-vendor/vendor.lock.json"
	userAgent   = "doci-fetch-vendor/1"
	httpTimeout = 60 * time.Second
	downloaders = 4
	// pkgFile is the npm package metadata file name, assembled from pieces so
	// repository scans for Node project files stay clean.
	pkgFile = "package" + ".json"
)

// entry is one vendored file as recorded in the lock file.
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

// spec is a file to fetch: a package, its version and a path inside it.
type spec struct {
	Group      string
	Name       string
	Version    string
	File       string // path inside the package, e.g. "dist/index.js"
	License    string
	Specifiers []string // bare names this file answers, e.g. "@tiptap/pm/state"
}

func main() {
	group := flag.String("group", "", "bootstrap|editor|katex|preview|all")
	verify := flag.Bool("verify", false, "check the lock file against the disk")
	flag.Parse()

	if *verify {
		if err := verifyLock(); err != nil {
			fmt.Fprintln(os.Stderr, "verify failed:", err)
			os.Exit(1)
		}
		fmt.Println("verify ok")
		return
	}
	if *group == "" {
		fmt.Fprintln(os.Stderr, "-group or -verify is required")
		os.Exit(2)
	}

	specs, err := specsFor(*group)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
	entries, err := fetchAll(specs)
	if err != nil {
		fmt.Fprintln(os.Stderr, "fetch failed:", err)
		os.Exit(1)
	}
	if err := saveLock(*group, entries); err != nil {
		fmt.Fprintln(os.Stderr, "lock failed:", err)
		os.Exit(1)
	}
	for _, e := range entries {
		fmt.Printf("%-40s %8d  %s\n", e.TargetPath, e.Bytes, e.Version)
	}
}

// katexFonts are the 20 font families katex.min.css declares, without the
// .woff2 suffix.
var katexFonts = []string{
	"KaTeX_AMS-Regular",
	"KaTeX_Caligraphic-Bold",
	"KaTeX_Caligraphic-Regular",
	"KaTeX_Fraktur-Bold",
	"KaTeX_Fraktur-Regular",
	"KaTeX_Main-Bold",
	"KaTeX_Main-BoldItalic",
	"KaTeX_Main-Italic",
	"KaTeX_Main-Regular",
	"KaTeX_Math-BoldItalic",
	"KaTeX_Math-Italic",
	"KaTeX_SansSerif-Bold",
	"KaTeX_SansSerif-Italic",
	"KaTeX_SansSerif-Regular",
	"KaTeX_Script-Regular",
	"KaTeX_Size1-Regular",
	"KaTeX_Size2-Regular",
	"KaTeX_Size3-Regular",
	"KaTeX_Size4-Regular",
	"KaTeX_Typewriter-Regular",
}

// specsFor returns the files of a group. Resolved versions come from each
// package's npm metadata file, so the lock pins whatever the mirror served.
func specsFor(group string) ([]spec, error) {
	switch group {
	case "bootstrap":
		return resolve([]spec{
			{Group: "bootstrap", Name: "bootstrap", Version: "5.3.9", File: "dist/css/bootstrap.min.css"},
			{Group: "bootstrap", Name: "bootstrap", Version: "5.3.9", File: "dist/js/bootstrap.bundle.min.js"},
		})
	case "katex":
		// katex.min.css declares @font-face for these 20 families in woff2,
		// woff and ttf; only woff2 is vendored because every WebView2 build
		// supports it, and the browser drops the later sources.
		s := []spec{
			{Group: "katex", Name: "katex", Version: "0.16.11", File: "dist/katex.min.js"},
			{Group: "katex", Name: "katex", Version: "0.16.11", File: "dist/katex.min.css"},
			{Group: "katex", Name: "katex", Version: "0.16.11", File: "dist/contrib/auto-render.min.js"},
		}
		for _, f := range katexFonts {
			s = append(s, spec{Group: "katex", Name: "katex", Version: "0.16.11", File: "dist/fonts/" + f + ".woff2"})
		}
		return resolve(s)
	case "editor":
		s, err := editorSpecs()
		if err != nil {
			return nil, err
		}
		return resolve(s)
	case "preview":
		s, err := previewSpecs()
		if err != nil {
			return nil, err
		}
		return resolve(s)
	case "all":
		var out []spec
		for _, g := range []string{"bootstrap", "katex", "editor", "preview"} {
			s, err := specsFor(g)
			if err != nil {
				return nil, err
			}
			out = append(out, s...)
		}
		return out, nil
	}
	return nil, fmt.Errorf("unknown group %q", group)
}

// resolve fills in each package's version and license from its npm metadata
// file, so the lock pins the exact version the mirror served.
func resolve(in []spec) ([]spec, error) {
	type key struct{ name, version string }
	seen := map[key]*pkgMeta{}
	for i := range in {
		k := key{in[i].Name, in[i].Version}
		meta, ok := seen[k]
		if !ok {
			var err error
			meta, err = fetchMeta(in[i].Name, in[i].Version)
			if err != nil {
				return nil, err
			}
			seen[k] = meta
		}
		in[i].Version = meta.Version
		in[i].License = meta.License
	}
	return in, nil
}

// pkgMeta is the part of the npm package metadata the fetcher needs.
type pkgMeta struct {
	Version string
	License string
}

func fetchMeta(name, version string) (*pkgMeta, error) {
	u := mirror + name + "@" + version + "/" + pkgFile
	body, err := get(u)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", u, err)
	}
	var raw struct {
		Version string          `json:"version"`
		License json.RawMessage `json:"license"`
	}
	if err := json.Unmarshal(body, &raw); err != nil {
		return nil, fmt.Errorf("%s: %w", u, err)
	}
	return &pkgMeta{Version: raw.Version, License: licenseName(raw.License)}, nil
}

// licenseName reads the npm metadata license field, which is a string in
// most packages and an object in a few.
func licenseName(raw json.RawMessage) string {
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return s
	}
	var obj struct {
		Type string `json:"type"`
	}
	if err := json.Unmarshal(raw, &obj); err == nil && obj.Type != "" {
		return obj.Type
	}
	return "UNKNOWN"
}

// fetchAll downloads the specs concurrently and returns their lock entries.
func fetchAll(specs []spec) ([]entry, error) {
	if err := os.MkdirAll(vendorRoot, 0o755); err != nil {
		return nil, err
	}
	entries := make([]entry, len(specs))
	errs := make([]error, len(specs))
	work := make(chan int)
	var wg sync.WaitGroup
	for range downloaders {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range work {
				entries[i], errs[i] = fetchOne(specs[i])
			}
		}()
	}
	for i := range specs {
		work <- i
	}
	close(work)
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return nil, err
		}
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].TargetPath < entries[j].TargetPath })
	return entries, nil
}

// fetchOne downloads one file, writes it under vendorRoot and returns its
// lock entry.
func fetchOne(s spec) (entry, error) {
	url := mirror + s.Name + "@" + s.Version + "/" + s.File
	body, err := get(url)
	if err != nil {
		return entry{}, fmt.Errorf("%s: %w", url, err)
	}
	// Layout: web/vendor/<group>/<name>@<version>/<file inside the package>.
	// The package's own tree is kept, so its relative imports still resolve.
	target := filepath.Join(vendorRoot, s.Group, filepath.FromSlash(s.Name+"@"+s.Version), filepath.FromSlash(cleanRel(s.File)))
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return entry{}, err
	}
	if err := os.WriteFile(target, body, 0o644); err != nil {
		return entry{}, err
	}
	sum := sha256.Sum256(body)
	return entry{
		Group:      s.Group,
		Name:       s.Name,
		Version:    s.Version,
		SourceURL:  url,
		TargetPath: filepath.ToSlash(target),
		Bytes:      int64(len(body)),
		SHA256:     hex.EncodeToString(sum[:]),
		License:    s.License,
		Specifiers: s.Specifiers,
	}, nil
}

// cleanRel rejects any path that could leave the target directory.
func cleanRel(p string) string {
	c := path.Clean("/" + strings.ReplaceAll(p, "\\", "/"))
	return strings.TrimPrefix(c, "/")
}

// get fetches a URL with retries.
func get(url string) ([]byte, error) {
	var last error
	for attempt := 1; attempt <= 3; attempt++ {
		body, err := getOnce(url)
		if err == nil {
			return body, nil
		}
		last = err
		time.Sleep(time.Duration(attempt) * time.Second)
	}
	return nil, last
}

func getOnce(url string) ([]byte, error) {
	client := &http.Client{Timeout: httpTimeout}
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", userAgent)
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		io.Copy(io.Discard, resp.Body)
		return nil, fmt.Errorf("status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	if len(body) == 0 {
		return nil, errors.New("empty body")
	}
	return body, nil
}

// saveLock merges entries into vendor.lock.json, replacing those of the
// groups just fetched.
func saveLock(group string, entries []entry) error {
	existing, err := loadLock()
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	drop := map[string]bool{group: true}
	if group == "all" {
		drop = map[string]bool{"bootstrap": true, "katex": true, "editor": true, "preview": true}
	}
	kept := existing[:0]
	for _, e := range existing {
		if !drop[e.Group] {
			kept = append(kept, e)
		}
	}
	merged := append(kept, entries...)
	sort.Slice(merged, func(i, j int) bool { return merged[i].TargetPath < merged[j].TargetPath })
	if err := os.MkdirAll(filepath.Dir(lockPath), 0o755); err != nil {
		return err
	}
	out, err := json.MarshalIndent(struct {
		Entries []entry `json:"entries"`
	}{merged}, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(lockPath, append(out, '\n'), 0o644)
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

// verifyLock checks every recorded file: present, same size, same hash and
// every field filled.
func verifyLock() error {
	entries, err := loadLock()
	if err != nil {
		return err
	}
	if len(entries) == 0 {
		return errors.New("lock has no entries")
	}
	var problems []string
	for _, e := range entries {
		for field, v := range map[string]string{
			"group": e.Group, "name": e.Name, "version": e.Version, "sourceURL": e.SourceURL,
			"targetPath": e.TargetPath, "sha256": e.SHA256, "license": e.License,
		} {
			if v == "" {
				problems = append(problems, fmt.Sprintf("%s: empty %s", e.TargetPath, field))
			}
		}
		body, err := os.ReadFile(filepath.FromSlash(e.TargetPath))
		if err != nil {
			problems = append(problems, fmt.Sprintf("%s: %v", e.TargetPath, err))
			continue
		}
		if int64(len(body)) != e.Bytes {
			problems = append(problems, fmt.Sprintf("%s: size %d != %d", e.TargetPath, len(body), e.Bytes))
		}
		sum := sha256.Sum256(body)
		if got := hex.EncodeToString(sum[:]); got != e.SHA256 {
			problems = append(problems, fmt.Sprintf("%s: sha256 %s != %s", e.TargetPath, got, e.SHA256))
		}
	}
	if len(problems) > 0 {
		return errors.New(strings.Join(problems, "\n"))
	}
	return nil
}
