package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
)

var digest string

func main() {
	defer func() {
		if recover() != nil {
			fmt.Fprintln(os.Stderr, "Setup stopped. Check package integrity, Windows policy and administrator privileges.")
			os.Exit(1)
		}
	}()

	exe, err := os.Executable()
	check(err)
	f, err := os.Open(exe)
	check(err)
	defer f.Close()
	z, err := zip.NewReader(f, size(f))
	check(err)
	dir, err := os.MkdirTemp("", "Diamond-")
	check(err)
	defer os.RemoveAll(dir)
	for _, entry := range z.File {
		if !filepath.IsLocal(entry.Name) {
			panic("invalid path")
		}
		path := filepath.Join(dir, entry.Name)
		if entry.FileInfo().IsDir() {
			continue
		}
		check(os.MkdirAll(filepath.Dir(path), 0700))
		r, e := entry.Open()
		check(e)
		w, e := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		check(e)
		_, e = io.Copy(w, r)
		check(e)
		check(w.Close())
		check(r.Close())
	}
	manifest, e := os.ReadFile(filepath.Join(dir, "SHA256SUMS"))
	check(e)
	if fmt.Sprintf("%x", sha256.Sum256(manifest)) != digest {
		panic("manifest mismatch")
	}
	script, e := os.ReadFile(filepath.Join(dir, "Install.ps1"))
	check(e)
	if !bytes.Contains(manifest, []byte(fmt.Sprintf("%x  Install.ps1\n", sha256.Sum256(script)))) {
		panic("installer integrity")
	}
	fmt.Println("Diamond UAE Worker 1.0.0-rc.5 | unsigned internal publisher | SHA256SUMS", digest)
	ps := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	cmd := exec.Command(ps, "-NoProfile", "-File", filepath.Join(dir, "Install.ps1"), "-Expected", digest, "-Setup", exe)
	if len(os.Args) == 2 && os.Args[1] == "--verify-only" {
		cmd.Args = append(cmd.Args, "-VerifyOnly")
	}
	cmd.Stdin = os.Stdin
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	check(cmd.Run())
}
func check(e error) {
	if e != nil {
		panic(e)
	}
}
func size(f *os.File) int64 { s, e := f.Stat(); check(e); return s.Size() }
