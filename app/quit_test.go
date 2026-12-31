package app

import "testing"

// TestQuitService: 文件→退出只调一次注入的退出钩子并回 OK（R-5.6.10）。
func TestQuitService(t *testing.T) {
	calls := 0
	svc := &AppService{}
	svc.QuitFunc = func() { calls++ }
	reply := svc.Quit()
	if !reply.OK || calls != 1 {
		t.Fatalf("Quit() = %+v, calls=%d; want ok and one call", reply, calls)
	}
}
