//go:build windows

package shell

import "golang.org/x/sys/windows/registry"

// webViewClientGUID is the EdgeUpdate client id of the WebView2 Runtime.
const webViewClientGUID = `{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}`

// WebViewVersion reports the installed WebView2 Runtime version for the About
// page (spec 4.2 item 2). It reads the EdgeUpdate keys the runtime registers;
// "unknown" means none of them could be read.
func WebViewVersion() string {
	paths := []string{
		`SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\` + webViewClientGUID,
		`SOFTWARE\Microsoft\EdgeUpdate\Clients\` + webViewClientGUID,
	}
	for _, root := range []registry.Key{registry.LOCAL_MACHINE, registry.CURRENT_USER} {
		for _, path := range paths {
			if v := readPV(root, path); v != "" {
				return v
			}
		}
	}
	return "unknown"
}

// readPV reads the pv value of one EdgeUpdate key, returning "" when absent.
func readPV(root registry.Key, path string) string {
	key, err := registry.OpenKey(root, path, registry.QUERY_VALUE)
	if err != nil {
		return ""
	}
	defer key.Close()
	value, _, err := key.GetStringValue("pv")
	if err != nil {
		return ""
	}
	return value
}
