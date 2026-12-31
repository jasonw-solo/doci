//go:build windows

package shell

import (
	"bufio"
	"encoding/json"
	"errors"
	"log"
	"net"
	"os"
	"path/filepath"
	"strings"

	"time"

	"golang.org/x/sys/windows"
)

// ErrForwardTimeout reports that another instance holds the single instance
// lock but did not take the open request in time (R-5.5.3, design 2.6.2).
var ErrForwardTimeout = errors.New("shell: the other instance did not answer")

// forwardTimeout is how long a later launch waits for the primary instance to
// take its open request (design 2.6.2).
const forwardTimeout = 10 * time.Second

// forwardedRequest is what a later launch sends over the loopback socket.
type forwardedRequest struct {
	Path string `json:"path"`
}

// Instance is the single instance guard of one launch (design 2.6.2).
type Instance struct {
	// Primary is true in the instance that owns the lock and runs the window.
	Primary  bool
	release  func()
	listen   net.Listener
	portFile string
	done     chan struct{}
}

// AcquireInstance checks the single instance lock named name. The first
// instance takes the lock, listens for open requests from later launches and
// returns Primary=true; onOpen receives each forwarded path on a background
// goroutine. A later launch forwards path to the primary instance and returns
// Primary=false, or ErrForwardTimeout when the primary does not answer within
// ten seconds (R-5.5.1, R-5.5.3, design 2.6.2).
func AcquireInstance(name, path string, onOpen func(path string)) (*Instance, error) {
	mutexName, err := windows.UTF16PtrFromString(`Local\` + name)
	if err != nil {
		return nil, err
	}
	handle, err := windows.CreateMutex(nil, false, mutexName)
	if err != nil && !errors.Is(err, windows.ERROR_ALREADY_EXISTS) {
		// Locking is not possible here: behave as the only instance rather
		// than refusing to start.
		log.Printf("shell.singleinstance: %v; running without the lock", err)
		inst := &Instance{Primary: true, release: func() {}}
		inst.startListener(name, onOpen)
		return inst, nil
	}
	if err != nil {
		// The mutex already exists: another doci runs this session.
		if handle != 0 {
			_ = windows.CloseHandle(handle)
		}
		return forwardInstance(name, path)
	}
	inst := &Instance{Primary: true, release: func() { _ = windows.CloseHandle(handle) }}
	inst.startListener(name, onOpen)
	return inst, nil
}

// Close releases the lock and stops taking forwarded requests.
func (i *Instance) Close() {
	if i == nil {
		return
	}
	if i.done != nil {
		close(i.done)
		i.done = nil
	}
	if i.listen != nil {
		_ = i.listen.Close()
		i.listen = nil
	}
	if i.portFile != "" {
		_ = os.Remove(i.portFile)
		i.portFile = ""
	}
	if i.release != nil {
		i.release()
		i.release = nil
	}
}

// portFilePath is the loopback endpoint the primary instance publishes for
// later launches.
func portFilePath(name string) string {
	safe := strings.NewReplacer(`\`, "_", "/", "_", ":", "_", " ", "_").Replace(name)
	return filepath.Join(os.TempDir(), "doci-instance-"+safe+".port")
}

// startListener serves forwarded open requests on a loopback port and
// publishes it so later launches find it (design 2.6.2: 本地回环转交路径).
func (i *Instance) startListener(name string, onOpen func(path string)) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Printf("shell.singleinstance: listen: %v", err)
		return
	}
	portFile := portFilePath(name)
	// Write the endpoint before serving so a later launch that finds the
	// mutex held can connect as soon as it starts retrying.
	if err := os.WriteFile(portFile, []byte(ln.Addr().String()), 0o600); err != nil {
		log.Printf("shell.singleinstance: publish endpoint: %v", err)
		_ = ln.Close()
		return
	}
	i.listen = ln
	i.portFile = portFile
	i.done = make(chan struct{})
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				select {
				case <-i.done:
					return
				default:
					return
				}
			}
			go serveForward(conn, onOpen)
		}
	}()
}

// serveForward reads one forwarded request, hands the path to onOpen and
// answers ok.
func serveForward(conn net.Conn, onOpen func(path string)) {
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(5 * time.Second))
	line, err := bufio.NewReader(conn).ReadBytes('\n')
	if err != nil {
		return
	}
	var req forwardedRequest
	if err := json.Unmarshal(line, &req); err != nil {
		return
	}
	if onOpen != nil {
		onOpen(req.Path)
	}
	_, _ = conn.Write([]byte("ok\n"))
}

// forwardInstance hands path to the instance holding the lock. A primary
// instance that is still starting may not have published its endpoint yet, so
// the launch retries until forwardTimeout and then answers ErrForwardTimeout
// (R-5.5.3).
func forwardInstance(name, path string) (*Instance, error) {
	deadline := time.Now().Add(forwardTimeout)
	for {
		remaining := time.Until(deadline)
		if remaining <= 0 {
			return nil, ErrForwardTimeout
		}
		if err := forwardOnce(name, path, remaining); err == nil {
			return &Instance{Primary: false, release: func() {}}, nil
		} else {
			log.Printf("shell.singleinstance: forward: %v", err)
		}
		if time.Until(deadline) <= 0 {
			return nil, ErrForwardTimeout
		}
		time.Sleep(100 * time.Millisecond)
	}
}

// forwardOnce tries to deliver path to the published endpoint, bounded by the
// remaining wait.
func forwardOnce(name, path string, wait time.Duration) error {
	raw, err := os.ReadFile(portFilePath(name))
	if err != nil {
		return err
	}
	addr := strings.TrimSpace(string(raw))
	if addr == "" {
		return errors.New("empty endpoint")
	}
	if wait > time.Second {
		wait = time.Second
	}
	conn, err := net.DialTimeout("tcp", addr, wait)
	if err != nil {
		return err
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(wait))
	body, err := json.Marshal(forwardedRequest{Path: path})
	if err != nil {
		return err
	}
	if _, err := conn.Write(append(body, '\n')); err != nil {
		return err
	}
	line, err := bufio.NewReader(conn).ReadString('\n')
	if err != nil {
		return err
	}
	if strings.TrimSpace(line) != "ok" {
		return errors.New("unexpected reply " + strings.TrimSpace(line))
	}
	return nil
}

// Alert shows a native message box; the second instance uses it when a
// forwarded open request times out (R-5.5.3) because it has no window yet.
func Alert(title, text string) {
	caption, err := windows.UTF16PtrFromString(title)
	if err != nil {
		return
	}
	body, err := windows.UTF16PtrFromString(text)
	if err != nil {
		return
	}
	const mbIconWarning = 0x00000030
	_, _ = windows.MessageBox(0, body, caption, mbIconWarning|windows.MB_OK|windows.MB_SETFOREGROUND)
}
