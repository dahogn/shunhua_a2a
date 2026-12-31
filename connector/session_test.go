package main

import (
	"context"
	"encoding/pem"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/zalando/go-keyring"
)

func TestIdentityScope(t *testing.T) {
	keyring.MockInit()
	vault = "Shunhua.test"
	if _, err := deviceKey(true); err != nil {
		t.Fatal(err)
	}
	base := session{Server: "https://company.test", UserID: "u", SpaceID: "a"}
	addr := "http://localhost:8000" + localCardPath
	get := func(s session, name string) string {
		key, err := s.proof(addr, name)
		if err != nil || len(key) != 47 {
			t.Fatal("invalid proof")
		}
		return key
	}
	token := get(base, "demo")
	if get(base, "demo") != token {
		t.Fatal("identity changed")
	}
	for _, s := range []session{
		{Server: "https://other.test", UserID: "u", SpaceID: "a"},
		{Server: base.Server, UserID: "v", SpaceID: "a"},
		{Server: base.Server, UserID: "u", SpaceID: "b"},
	} {
		if get(s, "demo") == token {
			t.Fatal("proof reused across scopes")
		}
	}
	if get(base, "other") == token {
		t.Fatal("new service inherited proof")
	}
	vault = "Shunhua.another"
	if _, err := deviceKey(true); err != nil {
		t.Fatal(err)
	}
	if get(base, "demo") == token {
		t.Fatal("new device inherited proof")
	}
}

func TestManagementOrigin(t *testing.T) {
	for _, origin := range []string{"http://example.test", "https://user@example.test", "https://example.test/path", "https://example.test/?secret", "http://localhost.example.test", "http://127.0.0.1:9#"} {
		if _, err := serverOrigin(origin); err == nil {
			t.Error("accepted untrusted origin")
		}
	}
	var called atomic.Bool
	second := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		called.Store(true)
	}))
	defer second.Close()
	first := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Origin") != "http://"+r.Host || r.Header.Get("Cookie") == "" {
			t.Error("expected matching origin and session")
		}
		http.Redirect(w, r, second.URL, http.StatusTemporaryRedirect)
	}))
	defer first.Close()
	s := session{Server: first.URL, CookieName: "better-auth.session_token", CookieValue: "example"}
	err := s.api(context.Background(), "auth/sign-out", struct{}{}, nil)
	if !errors.Is(err, serverError(307)) || called.Load() {
		t.Fatal("followed management redirect")
	}
}

func TestPrivateDeploymentCertificate(t *testing.T) {
	file := filepath.Join(t.TempDir(), "root.pem")
	if _, err := deploymentClient(file); err == nil {
		t.Fatal("missing CA file must fail closed")
	}
	if err := os.WriteFile(file, []byte("wrong file"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := deploymentClient(file); err == nil {
		t.Fatal("invalid CA file must fail closed")
	}
	var calls atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusNoContent)
	}))
	defer server.Close()
	cert := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw})
	if err := os.WriteFile(file, cert, 0600); err != nil {
		t.Fatal(err)
	}
	for _, scenario := range []struct {
		root, name string
		allowed    bool
	}{
		{"", "", false}, {file, "", true}, {file, "wrong.invalid", false},
	} {
		client, err := deploymentClient(scenario.root)
		if err != nil {
			t.Fatal(err)
		}
		if scenario.name != "" {
			client.Transport.(*http.Transport).TLSClientConfig.ServerName = scenario.name
		}
		res, err := client.Get(server.URL)
		if res != nil {
			res.Body.Close()
		}
		client.CloseIdleConnections()
		if (err == nil) != scenario.allowed {
			t.Fatal("unexpected TLS result", err)
		}
	}
	if calls.Load() != 1 {
		t.Fatal("unexpected delivery")
	}
}
