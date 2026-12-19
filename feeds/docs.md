# Documentation

The documentation for `@stewpot/feeds` covers more in-depth and advanced topics
such as running the cli reader as a system service.

You can start the reader anytime by executing
`deno run -RWNE jsr:@stewpot/feeds/cli reader` in your terminal. By creating a
system service, you can access the web interface anytime you want, without
having to execute the `reader` command everytime you want to be able to
read/consume feeds you have subscribed to.

The reader binds to `127.0.0.1` by default. To bind to a non-loopback hostname,
set `READER_USERNAME` and `READER_PASSWORD` environment variables; the reader
then requires HTTP Basic authentication on every route. Use a long, unique
password and serve non-loopback access only through HTTPS, such as via a reverse
proxy. The generic `HOSTNAME` environment variable does not configure the
reader's bind address; use `--hostname` or the `reader.hostname` config setting
instead.

## Reader language

The web reader supports English and Swedish. It selects a language from the
browser's `Accept-Language` preference and lets you override it with the
language selector in the footer. Your selection is saved in a cookie and takes
precedence over the browser preference.

## Where data is stored

By default the CLI keeps its config, feeds and items in `~/.stewpot/feeds`. Set
the `STEWPOT_ROOT` environment variable to an absolute path to use
`$STEWPOT_ROOT/feeds` instead.

`STEWPOT_DIR_OVERRIDE`, which pointed directly at the feeds directory, is
deprecated and prints a warning. It still works when `STEWPOT_ROOT` is not set;
when both are set, `STEWPOT_ROOT` wins. To migrate, set `STEWPOT_ROOT` to the
parent of the directory you used before.

# Run CLI reader as system service with caddy web server (WSL/Linux)

Instructions for installing caddy, are
[available at the caddy website](https://caddyserver.com/docs/install).

You'll also want to check out the documentation for
[running caddy as a system service](https://caddyserver.com/docs/running).
[Here
is the officially recommended system service file](https://github.com/caddyserver/dist/blob/master/init/caddy.service)
for caddy on Linux systems with systemd. There is also documentation for
[setting up a system service on Windows](https://caddyserver.com/docs/running#windows-service),
but that wont be covered in this guide.

Once caddy is installed and running as a system service, add whatever domains
you want to serve in the `Caddyfile` at `/etc/caddy/Caddyfile`. If you don't
have any domains, or don't want to serve the application publicly, you can use
the `.localhost` suffix.

The cli reader app is running on port 8000. By specifying port `443` we get
https automatically thanks to caddy. This is what a minimal working
configuration for caddy might look like.

```
# /etc/caddy/Caddyfile

feeds.localhost:443 {
        reverse_proxy http://localhost:8000
}
```

Next, set up a system service for the cli reader app at `/etc/systemd/system`,
you can name the file whatever you want, we'll use `feeds.service` for this
guide. Keep in mind that you'll need to add `.deno/bin` to `$PATH`, otherwise
the service wont be able to run the server.

```
[Unit]
Description=@stewpot/feeds/cli
After=network.target

[Service]
User=linux # user account
Environment="PATH=/home/linux/.deno/bin:$PATH"
#
# For an explicit non-loopback bind, store credentials in a root-readable
# environment file and set READER_USERNAME and READER_PASSWORD there.
#
# EnvironmentFile=/etc/stewpot/feeds-reader.env
#
# if deno is installed in the user home directory (`~/.deno/bin`).
#
ExecStart=/home/linux/.deno/bin/feeds reader
#
# you can also do something like
# ExecStart=/home/linux/.deno/bin/deno -RWEN jsr:@stewpot/feeds/cli
#
Restart=always

[Install]
WantedBy=multi-user.target
```

Now we have to enable the new service file by running
`sudo systemctl enable feeds.service`. Then run
`sudo systemctl start feeds.service` to start the service.

Last thing to do is to visit `https://feeds.localhost` in a browser. If that is
successful you're all set!

# Upgrading from the reader

Settings → About checks JSR for a newer version and offers an upgrade button. It
runs this install command (the same install as `feeds upgrade`):

```sh
deno install -RWNE -g -r -f --min-dep-age=0 --allow-run jsr:@stewpot/feeds@<version>/cli
```

The `-RWNE` flags grant the installed CLI read, write, network, and environment
permissions; `--allow-run` lets the reader run the installer itself. What happens
next depends on how the reader runs:

- **As a service**: the reader exits after installing and the service manager
  starts the new version. systemd is detected through its `INVOCATION_ID`
  variable; use `Restart=always` as in the unit above. For another service
  manager that restarts the reader, set `STEWPOT_SERVICE=1`.
- **Started by hand**: the running reader keeps serving the old version and
  shows a banner. Stop it with Ctrl+C and run `feeds reader` again to switch.
- **From a local checkout**: upgrades are off; pull and restart instead.
