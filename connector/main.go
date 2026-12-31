package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"runtime"
	"strconv"
	"strings"

	"golang.org/x/term"

	"shunhua/internal/i18n"
)

var version = "dev"

var help = i18n.Text(`舜华 Connector
  shunhua --version
  shunhua login [--server https://shunhua.example.com] [--email EMAIL] [--space ID] [--password-stdin]
  shunhua space [ID]
  shunhua connect [--auth 本机认证配置.json] [--client 本机代理端口] http://localhost:8000
  shunhua logout [--forget-device]

登录可交互选择空间。connect 在上传卡片之前确认发布范围。
本机代理和调用程序需配置相同的独立 SHUNHUA_PROXY_TOKEN。
使用 SHUNHUA_PROFILE 隔离多套登录和设备凭证。
设置 SHUNHUA_LANG=en 切换英文提示。`, `Shunhua Connector
  shunhua --version
  shunhua login [--server https://shunhua.example.com] [--email EMAIL] [--space ID] [--password-stdin]
  shunhua space [ID]
  shunhua connect [--auth LOCAL_AUTH.json] [--client LOCAL_PORT] http://localhost:8000
  shunhua logout [--forget-device]

Choose a space during sign-in. Confirm the scope before connect uploads your card.
Use the same dedicated SHUNHUA_PROXY_TOKEN for the local proxy and its clients.
Use SHUNHUA_PROFILE to separate accounts and device credentials.
Set SHUNHUA_LANG=zh-CN for Simplified Chinese.`)

var errUsage = errors.New(i18n.Text("命令参数无效，运行 shunhua --help 查看用法", "Invalid arguments. Run shunhua --help for usage."))
var input = bufio.NewReaderSize(os.Stdin, 4096)

func ask(prompt string) (string, error) {
	fmt.Fprint(os.Stderr, prompt)
	line, err := input.ReadSlice('\n')
	if err != nil && !(err == io.EOF && len(line) > 0) {
		return "", errors.New(i18n.Text("未收到有效输入，已取消", "Canceled. No valid input was received."))
	}
	return strings.TrimSuffix(strings.TrimSuffix(string(line), "\n"), "\r"), nil
}

func passwordFromInput(pipe bool) (string, error) {
	fd := int(os.Stdin.Fd())
	if !term.IsTerminal(fd) {
		if !pipe {
			return "", errors.New(i18n.Text("非交互登录请使用 --password-stdin 从安全管道读取密码", "Use --password-stdin with a secure pipe for non-interactive sign-in."))
		}
		return ask("")
	}
	fmt.Fprint(os.Stderr, i18n.Text("密码（输入隐藏） ", "Password (hidden) "))
	password, err := term.ReadPassword(fd)
	fmt.Fprintln(os.Stderr)
	if err != nil {
		return "", errors.New(i18n.Text("读取密码失败", "Could not read the password."))
	}
	return string(password), nil
}

func selectSpace(ctx context.Context, s *session, id string) error {
	spaces, err := s.spaces(ctx)
	if err != nil {
		return err
	}
	if id == "" {
		for i, v := range spaces {
			fmt.Fprintf(os.Stderr, "%d. %s (%s)\n", i+1, v.Name, v.ID)
		}
		answer, e := ask(i18n.Text("选择空间编号 ", "Select a space by number "))
		if e != nil {
			return e
		}
		i, e := strconv.Atoi(strings.TrimSpace(answer))
		if e != nil || i < 1 || i > len(spaces) {
			return errors.New(i18n.Text("空间编号无效", "Invalid space number."))
		}
		id = spaces[i-1].ID
	}
	for _, v := range spaces {
		if v.ID == id {
			s.SpaceID = id
			if err := s.save(); err != nil {
				return err
			}
			fmt.Printf(i18n.Text("当前部署 %s\n当前空间 %s (%s)\n", "Current deployment %s\nCurrent space %s (%s)\n"), s.Server, v.Name, id)
			return nil
		}
	}
	return errors.New(i18n.Text("请核对空间 ID 和加入状态", "Check the space ID and your membership."))
}

func login(ctx context.Context, args []string) error {
	flags := flag.NewFlagSet("login", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	server := flags.String("server", "", "")
	email := flags.String("email", "", "")
	selected := flags.String("space", "", "")
	pipe := flags.Bool("password-stdin", false, "")
	if flags.Parse(args) != nil || flags.NArg() != 0 {
		return errUsage
	}
	var err error
	if *server == "" {
		*server, err = ask(i18n.Text("部署根地址 ", "Deployment URL "))
		if err != nil {
			return err
		}
	}
	origin, err := serverOrigin(strings.TrimSpace(*server))
	if err != nil {
		return err
	}
	fmt.Fprintln(os.Stderr, i18n.Text("登录部署", "Signing in to"), origin)
	if *email == "" {
		*email, err = ask(i18n.Text("邮箱 ", "Email "))
		if err != nil {
			return err
		}
	}
	if _, err = deviceKey(true); err != nil {
		return err
	}
	password, err := passwordFromInput(*pipe)
	if err != nil {
		return err
	}
	s := &session{Server: origin}
	if err = s.api(ctx, "auth/sign-in/email", map[string]string{
		"email": strings.TrimSpace(*email), "password": password}, nil); err != nil {
		return err
	}
	old, _ := loadSession()
	if err = selectSpace(ctx, s, *selected); err != nil {
		_ = s.api(ctx, "auth/sign-out", struct{}{}, nil)
		return err
	}
	if old != nil && old.CookieValue != s.CookieValue {
		if err = old.api(ctx, "auth/sign-out", struct{}{}, nil); err != nil {
			fmt.Fprintln(os.Stderr, i18n.Text("原部署的会话未确认注销，请在 Console 核对。", "Could not confirm sign-out from the previous deployment. Check your sessions in the console."))
		}
	}
	return nil
}

func connect(ctx context.Context, s *session, args []string) error {
	flags := flag.NewFlagSet("connect", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	port := flags.String("client", "", "")
	config := flags.String("auth", "", "")
	if flags.Parse(args) != nil || flags.NArg() != 1 || flags.NFlag() != len(nonEmpty(*port, *config)) {
		return errUsage
	}
	proxy, err := proxyOptions(*port)
	if err != nil {
		return err
	}
	origin := flags.Arg(0)
	list, err := s.spaces(ctx)
	if err != nil {
		return err
	}
	var target space
	for _, entry := range list {
		if entry.ID == s.SpaceID {
			target = entry
			break
		}
	}
	if target.ID == "" {
		return errors.New(i18n.Text("已失去当前空间权限，请用 shunhua space 重新选择", "You lost access to the current space. Run shunhua space to select another."))
	}
	auth, err := loadLocalAuth(origin, *config)
	if err != nil {
		return err
	}
	service, err := readLocalWithAuth(ctx, origin, auth)
	if err != nil {
		return err
	}
	proof, err := s.proof(service.CardURL, service.Name)
	if err != nil {
		return err
	}
	fmt.Printf(i18n.Text("部署 %s\n空间 %s (%s)\n服务 %s · %s\n卡片 GET %s\n业务 POST / OPTIONS %s\n", "Deployment %s\nSpace %s (%s)\nService %s · %s\nCard GET %s\nService POST / OPTIONS %s\n"),
		s.Server, target.Name, target.ID, service.Name, service.Version, service.CardURL, service.RPCURL)
	if auth != nil {
		fmt.Println(i18n.Text("Connector 在本机执行认证。请确认卡片的描述、示例、扩展和业务响应均可共享。", "Connector authenticates locally. Check that descriptions, examples, extensions and service responses can be shared."))
	}
	fmt.Println(i18n.Text("上传公开卡片。发布后，该空间获授权的成员和智能体可通过网关调用此服务。", "This uploads the public card. Authorized members and agents in this space can then call the service through the gateway."))
	if proxy != nil {
		fmt.Printf(i18n.Text("本机代理 http://%s 仅以此智能体的身份访问当前空间。\n", "The local proxy http://%s accesses only this space as this agent.\n"), proxy.host)
		fmt.Println(i18n.Text("新身份将启用 Client。未签发过密钥时创建 90 天密钥，已有身份需在管理页启用 Client。", "New identities get Client access. Enable Client under Manage for an existing identity. A 90-day key is created if none has ever been issued."))
	}
	answer, err := ask(i18n.Text("确认授权并绑定本机服务？[y/N] ", "Authorize and bind this local service? [y/N] "))
	if err != nil {
		return err
	}
	switch strings.ToLower(strings.TrimSpace(answer)) {
	case "y", "yes", "是":
	default:
		fmt.Println(i18n.Text("已取消", "Canceled"))
		return nil
	}
	var bound struct{ ID string }
	binding := map[string]any{
		"proof": proof, "cardUrl": service.CardURL, "rpcUrl": service.RPCURL, "card": service.Card,
	}
	var listener net.Listener
	if proxy != nil {
		listener, err = proxy.listen()
		if err != nil {
			return err
		}
		defer listener.Close()
		binding["client"] = true
	}
	if err = s.api(ctx, "spaces/"+s.SpaceID+"/connectors", binding, &bound); err != nil {
		if proxy != nil && errors.Is(err, serverError(409)) {
			return errors.New(i18n.Text("请在 Console 确认已启用 Client，密钥已撤销、到期或接管后需要重置", "Check that Client is enabled in the console. Reset the key after revocation, expiration or a takeover."))
		}
		return err
	}
	if !validID.MatchString(bound.ID) || cardSecret.MatchString(bound.ID) {
		return errors.New(i18n.Text("绑定结果无效", "Invalid binding result."))
	}
	fmt.Println(i18n.Text("已绑定智能体", "Bound agent"), bound.ID)
	if proxy == nil {
		return s.publish(ctx, bound.ID, service, binding)
	}
	// 重连只换取入站票据，不能启用 Client 或签发密钥。
	delete(binding, "client")
	return proxy.serve(ctx, s, bound.ID, listener, func(ctx context.Context) error {
		return s.publish(ctx, bound.ID, service, binding)
	})
}

func run(ctx context.Context, args []string) error {
	if len(args) == 1 && args[0] == "--version" {
		fmt.Printf("shunhua %s %s/%s\n", version, runtime.GOOS, runtime.GOARCH)
		return nil
	}
	if len(args) == 0 || args[0] == "--help" || args[0] == "help" {
		fmt.Println(help)
		return nil
	}
	if err := openVault(); err != nil {
		return err
	}
	switch args[0] {
	case "login":
		return login(ctx, args[1:])
	case "logout":
		if len(args) > 2 || (len(args) == 2 && args[1] != "--forget-device") {
			return errUsage
		}
		if err := signOut(ctx, len(args) == 2); err != nil {
			return err
		}
		fmt.Println(i18n.Text("已退出登录", "Signed out"))
		return nil
	case "space", "connect":
		s, err := loadSession()
		if err != nil {
			return err
		}
		if args[0] == "connect" {
			return connect(ctx, s, args[1:])
		}
		if len(args) > 2 {
			return errUsage
		}
		var id string
		if len(args) == 2 {
			id = args[1]
		}
		return selectSpace(ctx, s, id)
	default:
		return errUsage
	}
}

func main() {
	if err := run(context.Background(), os.Args[1:]); err != nil && !errors.Is(err, context.Canceled) {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
