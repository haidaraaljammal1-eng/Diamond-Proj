package main

import (
	"golang.org/x/sys/windows"
	"os/exec"
	"testing"
	"time"
)

func TestBounds(t *testing.T) {
	for i := 0; i < 100; i++ {
		d := delay(i)
		if d < time.Second || d >= 65*time.Second {
			t.Fatal(d)
		}
	}
}
func TestJob(t *testing.T) {
	c := exec.Command("ping.exe", "-n", "30", "127.0.0.1")
	if e := c.Start(); e != nil {
		t.Fatal(e)
	}
	defer c.Process.Kill()
	j, e := protectTree(c.Process.Pid)
	if e != nil {
		t.Fatal(e)
	}
	done := make(chan error, 1)
	go func() { done <- c.Wait() }()
	select {
	case <-done:
		t.Fatal("child failed before job close")
	case <-time.After(300 * time.Millisecond):
	}
	if err := windows.CloseHandle(j); err != nil {
		t.Fatal(err)
	}
	// Windows can return exit code zero for JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE.
	select {
	case <-done:
	case <-time.After(4 * time.Second):
		t.Fatal("child escaped job")
	}
}

func TestConcurrentContainment(t *testing.T) {
	for i := 0; i < 16; i++ {
		t.Run("job", func(t *testing.T) {
			t.Parallel()
			for n := 0; n < 10000; n++ {
				d := delay(n % 100)
				if d < time.Second || d >= 65*time.Second {
					t.Fatal(d)
				}
			}
			TestJob(t)
		})
	}
}
