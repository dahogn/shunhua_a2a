package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"math/rand/v2"
	"net"
	"net/http"
	"os"
	"os/signal"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"shunhua/internal/i18n"
)

var (
	ticketFormat    = regexp.MustCompile("^sht_[A-Za-z0-9_-]{43}$")
	errReauthorize  = errors.New(i18n.Text("授权失效或本地卡片已变更，请检查权限与服务后重新执行 shunhua connect", "Access expired or the local card changed. Check permissions and the service, then run shunhua connect again."))
	errDisconnected = errors.New(i18n.Text("隧道已断开", "Tunnel disconnected."))
)

// 只把已发起的 WebSocket 交给标准库 HTTP/2 服务端。没有本机监听端口。
type singleSocket struct {
	net.Conn
	done     chan struct{}
	once     sync.Once
	accepted bool
	denied   atomic.Bool
}

func (s *singleSocket) Addr() net.Addr { return s.LocalAddr() }
func (s *singleSocket) Accept() (net.Conn, error) {
	if !s.accepted {
		s.accepted = true
		return s, nil
	}
	<-s.done
	return nil, net.ErrClosed
}
func (s *singleSocket) Close() error {
	s.once.Do(func() { close(s.done); _ = s.Conn.Close() })
	return nil
}
func (s *singleSocket) Read(b []byte) (int, error) {
	n, err := s.Conn.Read(b)
	if websocket.CloseStatus(err) == websocket.StatusPolicyViolation {
		s.denied.Store(true)
	}
	return n, err
}

func (s *session) channel(ctx context.Context, id, ticket string, service *localService) (bool, error) {
	client, err := management()
	if err != nil {
		return false, err
	}
	var ready atomic.Bool
	handler, cleanup, err := newTunnelHandler(service, func() {
		ready.Store(true)
		fmt.Println(i18n.Text("服务已上线", "Service online"), id)
	})
	if err != nil {
		return false, err
	}
	defer cleanup()
	endpoint := "ws" + strings.TrimPrefix(s.Server, "http") + "/api/connectors/" + id + "/tunnel"
	ws, res, err := websocket.Dial(ctx, endpoint, &websocket.DialOptions{
		HTTPClient: client,
		HTTPHeader: http.Header{"Authorization": {"Bearer " + ticket}},
	})
	if err != nil {
		if res != nil && res.StatusCode >= 300 && res.StatusCode < 500 {
			return false, serverError(res.StatusCode)
		}
		return false, errDisconnected
	}
	defer ws.CloseNow()
	conn := &singleSocket{Conn: websocket.NetConn(ctx, ws, websocket.MessageBinary), done: make(chan struct{})}
	ws.SetReadLimit(1024 * 1024)
	defer conn.Close()
	protocols := new(http.Protocols)
	protocols.SetUnencryptedHTTP2(true)
	server := http.Server{Handler: handler, Protocols: protocols, MaxHeaderBytes: 32 * 1024,
		ReadHeaderTimeout: 12 * time.Second,
		HTTP2:             &http.HTTP2Config{MaxConcurrentStreams: 64, SendPingTimeout: 20 * time.Second, PingTimeout: 10 * time.Second, WriteByteTimeout: 30 * time.Second},
		BaseContext:       func(net.Listener) context.Context { return ctx },
		ErrorLog:          log.New(io.Discard, "", 0),
	}
	stop := context.AfterFunc(ctx, func() { _ = ws.CloseNow() })
	defer stop()
	_ = server.Serve(conn)
	if conn.denied.Load() {
		return ready.Load(), errReauthorize
	}
	return ready.Load(), errDisconnected
}

func (s *session) publish(ctx context.Context, id string, service *localService, binding map[string]any) error {
	ctx, stop := signal.NotifyContext(ctx, os.Interrupt)
	defer stop()
	route := "spaces/" + s.SpaceID + "/connectors/" + id + "/tickets"
	delay := time.Second
	established := false
	for ctx.Err() == nil {
		var next struct{ Ticket string }
		err := s.api(ctx, route, binding, &next)
		if err == nil {
			if !ticketFormat.MatchString(next.Ticket) {
				return errReauthorize
			}
			var ready bool
			ready, err = s.channel(ctx, id, next.Ticket, service)
			if ready {
				established = true
				delay = time.Second
			}
		}
		if ctx.Err() != nil {
			return nil
		}
		if errors.Is(err, errReauthorize) {
			return err
		}
		var status serverError
		if errors.As(err, &status) && status < 500 && status != 429 && !(status == 409 && established) {
			if status == 409 {
				return errors.New(i18n.Text("此智能体已有活动连接，请先关闭原连接", "This agent has an active connection. Close it first."))
			}
			return status
		}
		if !established {
			return errors.New(i18n.Text("服务未能上线，请检查入口的 WebSocket 支持和本地卡片及业务地址", "The service could not connect. Check WebSocket support at the gateway and the local card and service URLs."))
		}
		fmt.Fprintln(os.Stderr, i18n.Text("正在重新验证连接，已发出的业务请求不会重发。", "Revalidating the connection. Previously sent requests will not be retried."))
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(delay + rand.N(delay/2)):
		}
		delay = min(delay*2, 30*time.Second)
	}
	return nil
}
