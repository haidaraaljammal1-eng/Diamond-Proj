// Adapted from Diamond synthetic service candidate 0.2.0-svc-demo.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"log"
	"math/rand/v2"
	"os"
	"os/exec"
	"path/filepath"
	"time"
	"unsafe"
)

const name = "DiamondUAEWorker"

type handler struct{}

func delay(n int) time.Duration {
	return (time.Second << min(n, 6)) + time.Duration(rand.IntN(1000))*time.Millisecond
}
func protectTree(pid int) (windows.Handle, error) {
	job, e := windows.CreateJobObject(nil, nil)
	if e != nil {
		return 0, e
	}
	info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	_, e = windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info)))
	if e == nil {
		var p windows.Handle
		p, e = windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(pid))
		if e == nil {
			defer windows.CloseHandle(p)
			e = windows.AssignProcessToJobObject(job, p)
		}
	}
	if e != nil {
		windows.CloseHandle(job)
		return 0, e
	}
	return job, nil
}
func run(ctx context.Context, root, data string) {
	config, e := os.ReadFile(filepath.Join(data, "config.json"))
	if e != nil || !json.Valid(config) {
		return
	}
	state := filepath.Join(data, "state")
	cmd := exec.Command(filepath.Join(root, "node.exe"), filepath.Join(root, "gate.cjs"))
	cmd.Dir = root
	cmd.Env = []string{"SystemDrive=" + filepath.VolumeName(os.Getenv("SystemRoot")), "ProgramData=" + os.Getenv("ProgramData"), "SystemRoot=" + os.Getenv("SystemRoot"), "PATH=" + filepath.Join(os.Getenv("SystemRoot"), "System32"), "TEMP=" + state, "TMP=" + state, "USERPROFILE=" + state, "LOCALAPPDATA=" + state, "APPDATA=" + state, "PLAYWRIGHT_BROWSERS_PATH=" + filepath.Join(root, "browsers")}
	pipe, e := cmd.StdinPipe()
	if e != nil {
		return
	}
	defer pipe.Close()
	if cmd.Start() != nil {
		return
	}
	// gate.cjs cannot load the engine until assigned. Parent death closes stdin.
	job, e := protectTree(cmd.Process.Pid)
	if e != nil {
		cmd.Process.Kill()
		cmd.Wait()
		return
	}
	defer windows.CloseHandle(job)
	var c struct{ Secret []byte }
	if json.Unmarshal(config, &c) != nil || len(c.Secret) == 0 {
		pipe.Close()
		cmd.Wait()
		return
	}
	var out windows.DataBlob
	in := windows.DataBlob{Size: uint32(len(c.Secret)), Data: &c.Secret[0]}
	if windows.CryptUnprotectData(&in, nil, nil, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out) != nil {
		pipe.Close()
		cmd.Wait()
		return
	}
	secret := unsafe.Slice(out.Data, out.Size)
	json.NewEncoder(pipe).Encode(struct {
		Config json.RawMessage
		Key    []byte
		State  string
	}{config, secret, state})
	clear(secret)
	windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	done := make(chan struct{})
	go func() { cmd.Wait(); close(done) }()
	select {
	case <-done:
		return
	case <-ctx.Done():
		pipe.Close()
		select {
		case <-done:
		case <-time.After(12 * time.Second):
			windows.TerminateJobObject(job, 1)
		}
	}
}
func supervise(ctx context.Context) {
	exe, _ := os.Executable()
	data := filepath.Join(os.Getenv("ProgramData"), name)
	file := filepath.Join(data, "state", "host.log")
	for n := 0; ctx.Err() == nil; n++ {
		start := time.Now()
		run(ctx, filepath.Dir(exe), data)
		if ctx.Err() != nil {
			return
		}
		if time.Since(start) > 5*time.Minute {
			n = 0
		}
		if st, e := os.Stat(file); e == nil && st.Size() > 65536 {
			os.Rename(file, file+".1")
		}
		if f, e := os.OpenFile(file, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600); e == nil {
			log.New(f, "", log.LstdFlags|log.LUTC).Println("engine unavailable; retry scheduled")
			f.Close()
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay(n)):
		}
	}
}
func (handler) Execute(_ []string, r <-chan svc.ChangeRequest, s chan<- svc.Status) (bool, uint32) {
	s <- svc.Status{State: svc.StartPending}
	mutex, e := windows.CreateMutex(nil, false, windows.StringToUTF16Ptr("Global\\DiamondUAEWorker"))
	if e != nil {
		return false, 1
	}
	defer windows.CloseHandle(mutex)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() { supervise(ctx); close(done) }()
	s <- svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown}
	for c := range r {
		switch c.Cmd {
		case svc.Interrogate:
			s <- c.CurrentStatus
		case svc.Stop, svc.Shutdown:
			s <- svc.Status{State: svc.StopPending, WaitHint: 16000}
			cancel()
			select {
			case <-done:
			case <-time.After(15 * time.Second):
			}
			return false, 0
		}
	}
	return false, 1
}
func main() {
	// Same supervised child path for interactive, isolated acceptance only.
	if len(os.Args) == 3 && os.Args[1] == "--console-demo" {
		root, _ := os.Executable()
		data := os.Args[2]
		raw, err := os.ReadFile(filepath.Join(data, "config.json"))
		var cfg struct{ Mode string }
		if err != nil || json.Unmarshal(raw, &cfg) != nil || cfg.Mode != "DEMO" {
			os.Exit(2)
		}
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		go func() { bufio.NewReader(os.Stdin).ReadByte(); cancel() }()
		run(ctx, filepath.Dir(root), data)
		if ctx.Err() == nil {
			os.Exit(1)
		}
		return
	}
	if svc.Run(name, handler{}) != nil {
		os.Exit(1)
	}
}
