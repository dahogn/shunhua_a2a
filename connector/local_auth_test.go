package main

import (
	"bytes"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
)

func authPath(t *testing.T, data any) string {
	t.Helper()
	raw, err := json.Marshal(data)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "local.json")
	if err := os.WriteFile(path, raw, 0600); err != nil {
		t.Fatal(err)
	}
	return path
}

func configured(t *testing.T, origin string, cfg map[string]any) *localAuth {
	t.Helper()
	cfg["rpcUrl"] = origin + tunnelRPC
	auth, err := loadLocalAuth(origin, authPath(t, cfg))
	if err != nil {
		t.Fatal(err)
	}
	return auth
}

func TestAuthenticatedLocalService(t *testing.T) {
	const key = "test-api-credential"
	const pass = "test-user-password"
	t.Setenv("AGENT_KEY", key)
	t.Setenv("AGENT_PASS", pass)
	var gets, posts atomic.Int32
	agent := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "OPTIONS" {
			if r.Header.Get("Authorization") != "" || r.Header.Get("X-Api-Key") != "" {
				t.Error("probe carried credentials")
			}
			w.WriteHeader(403)
			return
		}
		username, password, ok := r.BasicAuth()
		if !ok || username != "operator" || password != pass || r.Header.Get("X-Api-Key") != key || r.Header.Get("Cookie") != "" {
			w.WriteHeader(401)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.Method {
		case "GET":
			gets.Add(1)
			fmt.Fprintf(w, `{"name":"Test","version":"1","supportedInterfaces":[{"url":"http://%s%s","protocolBinding":"JSONRPC","protocolVersion":"1.0"}],
				"securitySchemes":{"key":{"apiKeySecurityScheme":{"name":"X-API-Key","location":"header"}},"login":{"httpAuthSecurityScheme":{"scheme":"basic"}}},
				"securityRequirements":[{"schemes":{"other":{}}},{"schemes":{"key":{},"login":{"list":[]}}}],
				"capabilities":{"extendedAgentCard":true},"signatures":[{"x":"test"}],
				"skills":[{"id":"a","securityRequirements":[{"schemes":{"key":{}}}]}]}`, r.Host, tunnelRPC)
		case "POST":
			switch posts.Add(1) {
			case 1:
				io.WriteString(w, `{"id":1,"result":"ok"}`)
			case 2:
				io.WriteString(w, `{"result":"test-api-\u0063redential"}`)
			case 3:
				w.Header().Set("A2A-Extensions", pass)
				io.WriteString(w, `{}`)
			case 4:
				w.WriteHeader(401)
				io.WriteString(w, pass)
			}
		}
	}))
	defer agent.Close()
	auth := configured(t, agent.URL, map[string]any{
		"card":   true,
		"apiKey": map[string]string{"header": "x-api-key", "valueEnv": "AGENT_KEY"},
		"basic":  map[string]string{"username": "operator", "passwordEnv": "AGENT_PASS"},
	})
	if _, err := readLocal(t.Context(), agent.URL); !errors.Is(err, errLocalAuth) {
		t.Fatal("public card accepted")
	}
	service, err := readLocalWithAuth(t.Context(), agent.URL, auth)
	if err != nil {
		t.Fatal(err)
	}
	handler, clean, err := newTunnelHandler(service, func() {})
	if err != nil {
		t.Fatal(err)
	}
	defer clean()
	card := tunnelResult(handler, tunnelRequest("GET", "/card"))
	if card.Code != 200 || gets.Load() != 2 || !bytes.Equal(card.Body.Bytes(), service.Card) ||
		echoes(card.Body.String(), []string{"security", "signatures", "extendedAgentCard", key, pass}) {
		t.Fatal("unexpected card projection")
	}
	if got := tunnelResult(handler, tunnelRequest("OPTIONS", "/rpc")); got.Code != 403 {
		t.Fatal("invalid probe")
	}
	tunnelResult(handler, tunnelRequest("POST", "/ready"))
	for i, want := range []int{200, 502, 502, 401} {
		req := tunnelRequest("POST", "/rpc")
		req.Header.Set("Authorization", "Bearer forged")
		req.Header.Set("X-Api-Key", "forged")
		req.Header.Set("Cookie", "forged")
		got := tunnelResult(handler, req)
		if got.Code != want || got.Header().Get("A2A-Extensions") != "" || (i > 0 && got.Body.Len() != 0) ||
			(i == 0 && got.Body.String() != `{"id":1,"result":"ok"}`) {
			t.Fatalf("unexpected reply %d (%d)", i, got.Code)
		}
	}
	if posts.Load() != 4 {
		t.Fatal("business call replayed")
	}
}

func tlsFiles(t *testing.T, server *httptest.Server) (string, string) {
	t.Helper()
	dir := t.TempDir()
	cert := server.TLS.Certificates[0]
	der, err := x509.MarshalPKCS8PrivateKey(cert.PrivateKey)
	if err != nil {
		t.Fatal(err)
	}
	write := func(name, typ string, data []byte) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, pem.EncodeToMemory(&pem.Block{Type: typ, Bytes: data}), 0600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	return write("cert.pem", "CERTIFICATE", cert.Certificate[0]), write("key.pem", "PRIVATE KEY", der)
}

func TestLocalMTLS(t *testing.T) {
	var calls atomic.Int32
	agent := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if len(r.TLS.PeerCertificates) != 1 || r.Header.Get("Authorization") != "" {
			t.Error("missing client certificate or unexpected authorization")
		}
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		if r.Method == "GET" {
			fmt.Fprintf(w, `{"name":"Local","version":"1","supportedInterfaces":[{"url":"https://%s%s","protocolBinding":"JSONRPC","protocolVersion":"1.0"}],"securitySchemes":{"tls":{"mtlsSecurityScheme":{}}},"securityRequirements":[{"schemes":{"tls":{}}}]}`, r.Host, tunnelRPC)
		} else {
			io.WriteString(w, `{}`)
		}
	}))
	agent.TLS = &tls.Config{ClientAuth: tls.RequireAnyClientCert}
	agent.StartTLS()
	defer agent.Close()
	cert, key := tlsFiles(t, agent)
	auth := configured(t, agent.URL, map[string]any{"caFile": cert, "certFile": cert, "keyFile": key})
	service, err := readLocalWithAuth(t.Context(), agent.URL, auth)
	if err != nil {
		t.Fatal(err)
	}
	handler, clean, err := newTunnelHandler(service, func() {})
	if err != nil {
		t.Fatal(err)
	}
	defer clean()
	tunnelResult(handler, tunnelRequest("POST", "/ready"))
	result := tunnelResult(handler, tunnelRequest("POST", "/rpc"))
	if result.Code != 200 || calls.Load() != 2 {
		t.Fatal("mutual TLS RPC failed")
	}
}

func TestLocalOAuth(t *testing.T) {
	const origin = "http://127.0.0.1:8000"
	t.Setenv("LOCAL_SECRET", "client-secret-value")
	var hits atomic.Int32
	issuer := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, pass, ok := r.BasicAuth()
		if !ok || user != "connector" || pass != "client-secret-value" || r.Method != "POST" || r.URL.Path != "/token" ||
			r.FormValue("grant_type") != "client_credentials" || r.FormValue("scope") != "rpc.execute" {
			t.Error("wrong token request")
		}
		w.Header().Set("Content-Type", "application/json")
		switch hits.Add(1) {
		case 1:
			io.WriteString(w, `{"access_token":"test-access-token","expires_in":300,"token_type":"Bearer","scope":"rpc.execute"}`)
		case 2:
			io.WriteString(w, `{"access_token":"denied-token","expires_in":300,"token_type":"Bearer","scope":"other"}`)
		case 3:
			http.Redirect(w, r, "/unexpected", http.StatusTemporaryRedirect)
		default:
			t.Error("redirect or retry")
		}
	}))
	defer issuer.Close()
	ca, _ := tlsFiles(t, issuer)
	auth := configured(t, origin, map[string]any{"oauth2": map[string]any{
		"clientId": "connector", "secretEnv": "LOCAL_SECRET", "tokenUrl": issuer.URL + "/token", "caFile": ca, "scopes": []string{"rpc.execute"},
	}})
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			req := httptest.NewRequest("POST", origin+tunnelRPC, nil)
			v, err := auth.inject(req)
			if err != nil || req.Header.Get("Authorization") != "Bearer test-access-token" || !echoes("test-access-token", v) {
				t.Error("token injection failed")
			}
		})
	}
	wg.Wait()
	if hits.Load() != 1 {
		t.Fatal("did not reuse token")
	}
	req := httptest.NewRequest("POST", origin+tunnelRPC, nil)
	auth.inject(req)
	auth.invalidate(&http.Response{StatusCode: 401, Request: req})
	for range 2 {
		if _, err := auth.inject(httptest.NewRequest("POST", origin+tunnelRPC, nil)); !errors.Is(err, errLocalAuth) {
			t.Fatal("accepted invalid token response")
		}
	}
	if hits.Load() != 3 {
		t.Fatal("unexpected issuer calls")
	}
}
