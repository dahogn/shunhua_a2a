package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/zalando/go-keyring"

	"shunhua/internal/i18n"
)

// 凭据库只保存当前登录和设备密钥。每个空间、账号和本机服务获得独立的绑定凭证。
type session struct {
	Server, UserID, SpaceID string
	CookieName, CookieValue string
}

type space struct{ ID, Name string }
type viewer struct {
	User struct {
		ID                 string
		MustChangePassword bool
	}
	Memberships []struct{ Space space }
}

var (
	errKeyring = errors.New(i18n.Text("无法使用系统凭据库，请先解锁凭据库或启动 Secret Service", "Unlock the system credential store or start Secret Service."))
	errLogin   = errors.New(i18n.Text("请执行 shunhua login 登录", "Run shunhua login to sign in."))
	validID    = regexp.MustCompile("^[A-Za-z0-9_-]{1,128}$")
	vault      string
)

func openVault() error {
	profile := os.Getenv("SHUNHUA_PROFILE")
	if profile == "" {
		profile = "default"
	}
	if !validID.MatchString(profile) {
		return errors.New(i18n.Text("SHUNHUA_PROFILE 仅支持字母、数字、连字符和下划线", "Use only letters, numbers, hyphens and underscores in SHUNHUA_PROFILE."))
	}
	vault = "Shunhua." + strings.ToLower(profile)
	return nil
}

func loadSession() (*session, error) {
	value, err := keyring.Get(vault, "session")
	if errors.Is(err, keyring.ErrNotFound) {
		return nil, errLogin
	}
	if err != nil {
		return nil, errKeyring
	}
	var s session
	if json.Unmarshal([]byte(value), &s) != nil || !validID.MatchString(s.UserID) ||
		!validID.MatchString(s.SpaceID) || !s.validCookie() {
		return nil, errLogin
	}
	origin, err := serverOrigin(s.Server)
	if err != nil || origin != s.Server {
		return nil, errLogin
	}
	return &s, nil
}

func (s *session) save() error {
	if !s.validCookie() || !validID.MatchString(s.UserID) || !validID.MatchString(s.SpaceID) {
		return errLogin
	}
	data, err := json.Marshal(s)
	if err != nil || keyring.Set(vault, "session", string(data)) != nil {
		return errKeyring
	}
	return nil
}

func (s *session) validCookie() bool {
	return (s.CookieName == "better-auth.session_token" || s.CookieName == "__Secure-better-auth.session_token") &&
		s.CookieValue != "" && !strings.ContainsAny(s.CookieValue, "\r\n; ")
}

func deviceKey(create bool) ([]byte, error) {
	encoded, err := keyring.Get(vault, "device")
	if create && errors.Is(err, keyring.ErrNotFound) {
		key := make([]byte, 32)
		rand.Read(key)
		encoded = base64.RawURLEncoding.EncodeToString(key)
		err = keyring.Set(vault, "device", encoded)
	}
	key, decodeErr := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil || decodeErr != nil || len(key) != 32 {
		return nil, errKeyring
	}
	return key, nil
}

func (s *session) proof(cardURL, name string) (string, error) {
	key, err := deviceKey(false)
	if err != nil {
		return "", err
	}
	scope, _ := json.Marshal([]string{s.Server, s.UserID, s.SpaceID, cardURL, name})
	mac := hmac.New(sha256.New, key)
	mac.Write(scope)
	return "shc_" + base64.RawURLEncoding.EncodeToString(mac.Sum(nil)), nil
}

func serverOrigin(raw string) (string, error) {
	invalid := errors.New(i18n.Text("请填写 HTTPS 部署根地址，本机开发可用 http://127.0.0.1:端口", "Enter the HTTPS origin of your deployment. For local development use http://127.0.0.1:PORT."))
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || u.User != nil || (u.Path != "" && u.Path != "/") ||
		u.Opaque != "" || strings.ContainsAny(raw, "?#%\\") || strings.HasSuffix(u.Host, ":") ||
		!localLabel(raw) || cardSecret.MatchString(raw) {
		return "", invalid
	}
	u.Host = strings.ToLower(u.Host)
	if (u.Scheme == "https" && u.Port() == "443") || (u.Scheme == "http" && u.Port() == "80") {
		u.Host = strings.TrimSuffix(u.Host, ":"+u.Port())
	}
	if u.Scheme == "http" {
		switch u.Hostname() {
		case "localhost":
			u.Host = "127.0.0.1" + strings.TrimPrefix(u.Host, "localhost")
		case "127.0.0.1", "::1":
		default:
			return "", invalid
		}
	} else if u.Scheme != "https" {
		return "", invalid
	}
	return u.Scheme + "://" + u.Host, nil
}

// 登录、隧道和代理共用部署证书策略。私有信任根只在当前进程内生效。
var management = sync.OnceValues(func() (*http.Client, error) {
	return deploymentClient(os.Getenv("SHUNHUA_CA_FILE"))
})

func deploymentClient(caFile string) (*http.Client, error) {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	if caFile != "" {
		pem, err := os.ReadFile(caFile)
		roots := x509.NewCertPool()
		if err != nil || !roots.AppendCertsFromPEM(pem) {
			return nil, errors.New(i18n.Text("请检查 SHUNHUA_CA_FILE 指定的 PEM 根证书文件", "Check the PEM root certificate file specified by SHUNHUA_CA_FILE."))
		}
		transport.TLSClientConfig = &tls.Config{RootCAs: roots}
	}
	return &http.Client{
		Transport:     transport,
		Timeout:       16 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}, nil
}

type serverError int

func (e serverError) Error() string {
	switch int(e) {
	case 400, 413, 422:
		return i18n.Text("部署拒绝了输入，请核对服务卡片、地址与授权范围", "The deployment rejected the request. Check the service card, URL and permissions.")
	case 401:
		return i18n.Text("登录失败或会话过期，请执行 shunhua login", "Sign-in failed or your session expired. Run shunhua login.")
	case 403, 404:
		return i18n.Text("未获授权，请核对账号、空间成员、负责人和启用状态", "Access denied. Check your account, space membership, service maintainer and service status.")
	case 409:
		return i18n.Text("绑定或服务状态已变化，请重新核对", "The binding or service status changed. Check it again.")
	case 429:
		return i18n.Text("访问过于频繁，请稍后再试", "Too many requests. Try again later.")
	}
	return fmt.Sprintf(i18n.Text("部署返回 HTTP %d，请核对服务状态", "The deployment returned HTTP %d. Check the service status."), e)
}

// 仅向当前部署的管理 API 附加登录会话。响应体和底层错误可能含私密信息。
func (s *session) api(ctx context.Context, path string, body, out any) error {
	var payload io.Reader
	method := http.MethodGet
	if body != nil {
		method = http.MethodPost
		data, err := json.Marshal(body)
		if err != nil {
			return errors.New(i18n.Text("无法编码请求", "Could not encode the request."))
		}
		payload = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, s.Server+"/api/"+path, payload)
	if err != nil {
		return errors.New(i18n.Text("部署地址无效", "Invalid deployment URL."))
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Shunhua", "web")
		req.Header.Set("Origin", s.Server)
	}
	if s.validCookie() {
		req.AddCookie(&http.Cookie{Name: s.CookieName, Value: s.CookieValue})
	}
	client, err := management()
	if err != nil {
		return err
	}
	res, err := client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return errors.New(i18n.Text("无法连接部署，请检查地址、网络与 TLS 证书", "Could not connect to the deployment. Check the URL, network and TLS certificate."))
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return serverError(res.StatusCode)
	}
	if path == "auth/sign-in/email" {
		for _, c := range res.Cookies() {
			if c.Name == "better-auth.session_token" || c.Name == "__Secure-better-auth.session_token" {
				if c.Secure && !strings.HasPrefix(s.Server, "https://") {
					return errLogin
				}
				s.CookieName, s.CookieValue = c.Name, c.Value
			}
		}
		if !s.validCookie() {
			return errLogin
		}
	}
	if out != nil && json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(out) != nil {
		return errors.New(i18n.Text("部署返回了无效响应，请确认输入的是舜华根地址", "Invalid response. Check that you entered the root URL of your Shunhua deployment."))
	}
	return nil
}

func (s *session) spaces(ctx context.Context) ([]space, error) {
	var me viewer
	if err := s.api(ctx, "me", nil, &me); err != nil {
		return nil, err
	}
	if me.User.MustChangePassword {
		return nil, errors.New(i18n.Text("请先在 Console 修改初始密码", "Change your initial password in the console first."))
	}
	if !validID.MatchString(me.User.ID) || (s.UserID != "" && me.User.ID != s.UserID) {
		return nil, errLogin
	}
	s.UserID = me.User.ID
	var list []space
	for _, m := range me.Memberships {
		if !validID.MatchString(m.Space.ID) || cardSecret.MatchString(m.Space.ID) || !localLabel(m.Space.Name) ||
			cardSecret.MatchString(m.Space.Name) {
			return nil, errors.New(i18n.Text("空间信息无法安全显示，请检查空间名称", "Cannot display space information safely. Check the space name."))
		}
		list = append(list, m.Space)
	}
	if len(list) == 0 {
		return nil, errors.New(i18n.Text("请先在 Console 创建或加入空间", "Create or join a space in the console first."))
	}
	return list, nil
}

func signOut(ctx context.Context, forget bool) error {
	s, err := loadSession()
	if err == nil {
		err = s.api(ctx, "auth/sign-out", struct{}{}, nil)
	} else if errors.Is(err, errLogin) {
		err = nil
	}
	for _, item := range []string{"session", "device"} {
		if item == "device" && !forget {
			continue
		}
		if e := keyring.Delete(vault, item); e != nil && !errors.Is(e, keyring.ErrNotFound) {
			return errKeyring
		}
	}
	if err != nil {
		return errors.New(i18n.Text("已清理本机登录，远端注销结果未知，请在 Console 核对会话", "Local sign-in data cleared. Check your sessions in the console to confirm remote sign-out."))
	}
	return nil
}
