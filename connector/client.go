package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"strconv"
	"time"

	"shunhua/internal/i18n"
)

type clientProxy struct {
	host, token string
}

func proxyOptions(port string) (*clientProxy, error) {
	if port == "" {
		return nil, nil
	}
	n, err := strconv.ParseUint(port, 10, 16)
	if err != nil || n == 0 || strconv.FormatUint(n, 10) != port {
		return nil, errors.New(i18n.Text("--client 请填写 1 到 65535 的本机端口", "Set --client to a local port from 1 to 65535."))
	}
	token := os.Getenv("SHUNHUA_PROXY_TOKEN")
	if !validProxyToken(token) {
		return nil, errors.New(i18n.Text("请为本机代理和调用程序配置独立的 SHUNHUA_PROXY_TOKEN，见接入指南", "Set a dedicated SHUNHUA_PROXY_TOKEN for the local proxy and its clients. See the integration guide."))
	}
	return &clientProxy{host: "127.0.0.1:" + port, token: token}, nil
}

// 与 Console 的负责人共用一把 Client 密钥。每个合法请求只取一次，轮换在下次调用生效。
func (s *session) clientCredential(id string) func(context.Context) (string, error) {
	return func(ctx context.Context) (string, error) {
		var value struct{ Key string }
		err := s.api(ctx, "spaces/"+s.SpaceID+"/registry/"+id+"/key/reveal", struct{}{}, &value)
		return value.Key, err
	}
}

// 在用户确认后、修改服务身份前占用指定的回环端口。监听的生命周期限定在 connect 进程内。
func (p *clientProxy) listen() (net.Listener, error) {
	listener, err := net.Listen("tcp4", p.host)
	if err != nil {
		return nil, errors.New(i18n.Text("无法监听本机代理端口，请核对端口是否可用", "Could not start the local proxy. Check that the port is available."))
	}
	return listener, nil
}

func (p *clientProxy) serve(ctx context.Context, s *session, id string, listener net.Listener, publish func(context.Context) error) error {
	handler, cleanup, err := newProxyHandler(s.Server, s.SpaceID, p.host, p.token, s.clientCredential(id))
	if err != nil {
		return errors.New(i18n.Text("代理配置无效，请检查登录与端口", "Invalid proxy configuration. Check your sign-in and port."))
	}
	defer cleanup()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	server := http.Server{
		Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second, WriteTimeout: proxyTimeout,
		MaxHeaderBytes: 32 << 10, IdleTimeout: 30 * time.Second, ErrorLog: log.New(io.Discard, "", 0),
		BaseContext: func(net.Listener) context.Context { return ctx },
	}
	done := make(chan error, 1)
	go func() {
		done <- server.Serve(listener)
		cancel()
	}()
	fmt.Println(i18n.Text("本机代理目录 http://", "Local proxy catalog http://") + p.host + "/spaces/" + s.SpaceID + "/agents")
	err = publish(ctx)
	cancel()
	_ = server.Close()
	if !errors.Is(<-done, http.ErrServerClosed) {
		return errors.New(i18n.Text("本机代理异常退出，请核对监听端口", "The local proxy stopped unexpectedly. Check the listening port."))
	}
	return err
}
