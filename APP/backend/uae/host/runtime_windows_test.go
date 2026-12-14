package main

import (
	"context"
	"encoding/json"
	"golang.org/x/sys/windows"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
	"unsafe"
)

// Opt in with an absolute staged runtime path. All state is disposable.
func TestPackagedEngine(t *testing.T) {
	root := os.Getenv("DIAMOND_TEST_PAYLOAD")
	if root == "" {
		t.Skip("no staged runtime")
	}
	data := t.TempDir()
	state := filepath.Join(data, "state")
	if err := os.Mkdir(state, 0700); err != nil {
		t.Fatal(err)
	}
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/tars-worker/device-health" || r.Header.Get("Authorization") != "Bearer synthetic-test" {
			http.Error(w, "denied", 403)
			return
		}
		w.Write([]byte("{\"data\":{\"accepted\":true,\"poll\":false}}"))
	}))
	defer api.Close()
	plain, _ := windows.UTF16FromString("synthetic-test")
	in := windows.DataBlob{Size: uint32((len(plain) - 1) * 2), Data: (*byte)(unsafe.Pointer(&plain[0]))}
	var out windows.DataBlob
	if e := windows.CryptProtectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_LOCAL_MACHINE, &out); e != nil {
		t.Fatal(e)
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	cfg, _ := json.Marshal(map[string]any{"Secret": unsafe.Slice(out.Data, out.Size), "Device": "00000000-0000-4000-8000-000000000001", "Mode": "DISCOVERY", "Url": api.URL + "/api/v1/tars-worker"})
	if err := os.WriteFile(filepath.Join(data, "config.json"), cfg, 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() { run(ctx, root, data); close(done) }()
	deadline := time.After(100 * time.Second)
	for {
		select {
		case <-deadline:
			t.Fatal("health timeout")
		case <-done:
			t.Fatal("early engine exit")
		case <-time.After(time.Second):
			raw, _ := os.ReadFile(filepath.Join(state, "health.json"))
			var status struct{ Connectivity, Browser string }
			if json.Unmarshal(raw, &status) != nil || status.Connectivity != "ONLINE" || status.Browser != "OK" {
				continue
			}
			cancel()
			select {
			case <-done:
				return
			case <-time.After(10 * time.Second):
				t.Fatal("graceful exit timeout")
			}
		}
	}
}
