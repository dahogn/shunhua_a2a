package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"golang.org/x/oauth2"
	"golang.org/x/oauth2/clientcredentials"
	"shunhua/internal/i18n"
)

// 配置文件仅引用本机凭证。业务地址来自操作者，不能由随后下载的卡片指定。
type authConfig struct {
	RPCURL    string `json:"rpcUrl"`
	Card      bool   `json:"card"`
	BearerEnv string `json:"bearerEnv"`
	Basic     *struct {
		Username    string `json:"username"`
		PasswordEnv string `json:"passwordEnv"`
	} `json:"basic"`
	APIKey *struct {
		Header   string `json:"header"`
		ValueEnv string `json:"valueEnv"`
	} `json:"apiKey"`
	OAuth2 *struct {
		TokenURL  string   `json:"tokenUrl"`
		ClientID  string   `json:"clientId"`
		SecretEnv string   `json:"secretEnv"`
		Scopes    []string `json:"scopes"`
		CAFile    string   `json:"caFile"`
	} `json:"oauth2"`
	CAFile   string `json:"caFile"`
	CertFile string `json:"certFile"`
	KeyFile  string `json:"keyFile"`
}

type localAuth struct {
	config  authConfig
	tls     *tls.Config
	headers http.Header
	secrets []string
	oauth   *clientcredentials.Config
	issuer  *http.Client
	mu      sync.Mutex
	cached  *oauth2.Token
}

var (
	errAuthConfig = errors.New(i18n.Text("请核对 --auth 配置、回环业务地址、本机环境变量和证书文件", "Check the --auth file, loopback RPC URL, local environment variables and certificates."))
	errLocalAuth  = errors.New(i18n.Text("本机认证失败，请核对配置与服务权限", "Local authentication failed. Check the configuration and service permissions."))
	envKey        = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_]*$`)
	headerName    = regexp.MustCompile(`^[a-zA-Z][a-zA-Z0-9-]{0,126}$`)
	bearerValue   = regexp.MustCompile(`^[a-zA-Z0-9._~+/-]+=*$`)
)

func nonEmpty(values ...string) []string {
	return slices.DeleteFunc(values, func(value string) bool { return value == "" })
}

func localSecret(key string) string {
	if !envKey.MatchString(key) || strings.HasPrefix(strings.ToUpper(key), "SHUNHUA_") {
		return ""
	}
	value := os.Getenv(key)
	if len(value) > 8192 || strings.ContainsAny(value, "\r\n") || cardSecret.MatchString(value) || !utf8.ValidString(value) {
		return ""
	}
	return value
}

func apiHeader(name string) bool {
	if !headerName.MatchString(name) {
		return false
	}
	n := strings.ToLower(name)
	for _, prefix := range []string{"a2a-", "x-a2a-", "x-shunhua", "x-forwarded-", "x-http-method", "x-original-", "x-rewrite-", "grpc-", "proxy-", "sec-", "content-", "accept"} {
		if strings.HasPrefix(n, prefix) {
			return false
		}
	}
	switch n {
	case "host", "authorization", "cookie", "set-cookie", "connection", "upgrade",
		"transfer-encoding", "trailer", "te", "expect", "keep-alive", "user-agent", "via",
		"forwarded", "origin", "referer", "range", "x-real-ip", "traceparent", "tracestate", "baggage", "idempotency-key", "x-idempotency-key":
		return false
	}
	return true
}

func tlsFor(ca, cert, key string) (*tls.Config, error) {
	cfg := &tls.Config{MinVersion: tls.VersionTLS12}
	if ca != "" {
		pem, err := os.ReadFile(ca)
		cfg.RootCAs = x509.NewCertPool()
		if err != nil || !cfg.RootCAs.AppendCertsFromPEM(pem) {
			return nil, errAuthConfig
		}
	}
	if cert != "" || key != "" {
		pair, err := tls.LoadX509KeyPair(cert, key)
		if err != nil {
			return nil, errAuthConfig
		}
		cfg.Certificates = []tls.Certificate{pair}
	}
	return cfg, nil
}

func loadLocalAuth(origin, path string) (*localAuth, error) {
	if path == "" {
		return nil, nil
	}
	data, err := os.ReadFile(path)
	if err != nil || len(data) > 64<<10 || !utf8.Valid(data) {
		return nil, errAuthConfig
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	var cfg authConfig
	if dec.Decode(&cfg) != nil || dec.Decode(new(any)) != io.EOF {
		return nil, errAuthConfig
	}
	if _, err := localEndpoint(origin, false); err != nil {
		return nil, err
	}
	if _, err := localEndpoint(cfg.RPCURL, true); err != nil || !strings.HasPrefix(cfg.RPCURL, strings.TrimSuffix(origin, "/")+"/") {
		return nil, errAuthConfig
	}
	auth := &localAuth{config: cfg, headers: make(http.Header)}
	if strings.HasPrefix(origin, "https://") {
		auth.tls, err = tlsFor(cfg.CAFile, cfg.CertFile, cfg.KeyFile)
		if err != nil {
			return nil, err
		}
	} else if cfg.CAFile != "" || cfg.CertFile != "" || cfg.KeyFile != "" {
		return nil, errAuthConfig
	}
	if cfg.BearerEnv != "" {
		value := localSecret(cfg.BearerEnv)
		if !bearerValue.MatchString(value) {
			return nil, errAuthConfig
		}
		auth.headers.Set("Authorization", "Bearer "+value)
		auth.secrets = append(auth.secrets, value)
	}
	if basic := cfg.Basic; basic != nil {
		pass := localSecret(basic.PasswordEnv)
		if pass == "" || !localLabel(basic.Username) || strings.Contains(basic.Username, ":") || cfg.BearerEnv != "" {
			return nil, errAuthConfig
		}
		req := &http.Request{Header: auth.headers}
		req.SetBasicAuth(basic.Username, pass)
		auth.secrets = append(auth.secrets, pass, strings.TrimPrefix(req.Header.Get("Authorization"), "Basic "))
	}
	if key := cfg.APIKey; key != nil {
		value := localSecret(key.ValueEnv)
		if !apiHeader(key.Header) || value == "" || strings.IndexFunc(value, func(r rune) bool { return r < 33 || r > 126 }) >= 0 {
			return nil, errAuthConfig
		}
		auth.headers.Set(key.Header, value)
		auth.secrets = append(auth.secrets, value)
	}
	if cfg.OAuth2 != nil {
		if err := auth.setupOAuth(); err != nil {
			return nil, err
		}
	}
	if len(auth.secrets) == 0 && cfg.CertFile == "" && cfg.CAFile == "" {
		return nil, errAuthConfig
	}
	return auth, nil
}

func (a *localAuth) setupOAuth() error {
	o := a.config.OAuth2
	secret := localSecret(o.SecretEnv)
	u, err := url.Parse(o.TokenURL)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || strings.ContainsAny(o.TokenURL, "?#") ||
		secret == "" || !localLabel(o.ClientID) || a.headers.Get("Authorization") != "" {
		return errAuthConfig
	}
	for _, scope := range o.Scopes {
		if !localLabel(scope) || strings.ContainsAny(scope, " \"\\") {
			return errAuthConfig
		}
	}
	t, err := tlsFor(o.CAFile, "", "")
	if err != nil {
		return err
	}
	// 发证端点仅取自本机配置，使用独立信任根和客户端，拒绝重定向和自动重试。
	a.issuer = &http.Client{
		Timeout:       8 * time.Second,
		Transport:     &http.Transport{TLSClientConfig: t, MaxResponseHeaderBytes: 64 << 10, DisableKeepAlives: true},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	a.oauth = &clientcredentials.Config{TokenURL: o.TokenURL, ClientID: o.ClientID, ClientSecret: secret,
		Scopes: o.Scopes, AuthStyle: oauth2.AuthStyleInHeader}
	a.secrets = append(a.secrets, secret)
	return nil
}

func (a *localAuth) token(ctx context.Context) (string, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.cached.Valid() {
		return a.cached.AccessToken, nil
	}
	token, err := a.oauth.Token(context.WithValue(ctx, oauth2.HTTPClient, a.issuer))
	if err != nil || !strings.EqualFold(token.TokenType, "Bearer") || len(token.AccessToken) > 8192 ||
		!bearerValue.MatchString(token.AccessToken) || cardSecret.MatchString(token.AccessToken) ||
		(!token.Expiry.IsZero() && !time.Now().Before(token.Expiry)) {
		return "", errLocalAuth
	}
	if granted, ok := token.Extra("scope").(string); ok {
		for _, scope := range a.config.OAuth2.Scopes {
			if !slices.Contains(strings.Fields(granted), scope) {
				return "", errLocalAuth
			}
		}
	}
	if !token.Expiry.IsZero() {
		a.cached = token
	}
	return token.AccessToken, nil
}

// 仅在完成地址核对后对本地请求注入凭证。连接探测不请求令牌。
func (a *localAuth) inject(req *http.Request) ([]string, error) {
	if a == nil || req.Method == http.MethodOptions {
		return nil, nil
	}
	values := slices.Clone(a.secrets)
	if req.Method == http.MethodGet {
		if !a.config.Card {
			return values, nil
		}
		rpc, _ := url.Parse(a.config.RPCURL)
		if req.URL.String() != rpc.Scheme+"://"+rpc.Host+localCardPath {
			return nil, errLocalAuth
		}
	} else if req.Method != http.MethodPost || req.URL.String() != a.config.RPCURL {
		return nil, errLocalAuth
	}
	for key, vals := range a.headers {
		req.Header.Set(key, vals[0])
	}
	if a.oauth != nil {
		value, err := a.token(req.Context())
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+value)
		values = append(values, value)
	}
	return values, nil
}

func (a *localAuth) invalidate(res *http.Response) {
	if a == nil || a.oauth == nil || res.StatusCode != http.StatusUnauthorized {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.cached != nil && res.Request.Header.Get("Authorization") == "Bearer "+a.cached.AccessToken {
		a.cached = nil
	}
}
