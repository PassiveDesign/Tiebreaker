# HTTPS

## Why a phone needs it

Browsers allow offline pages and installing to the home screen only over HTTPS, or on `localhost`.
Tiebreaker works over plain HTTP on your own network in a browser tab;
[what works without a connection](OFFLINE.md) does not. HTTPS also keeps your
password and session private on the way.

The certificate must be one the phone trusts. Tiebreaker does not do TLS itself: put a reverse
proxy in front of it.

## What the proxy must do

1. Hold a certificate for the name you use, here `tiebreaker.example.test`.
2. Pass the `Host` header unchanged, **including the port**. Every change is checked against it, so
   a proxy that rewrites it gets `403` on each save.
3. Send `X-Forwarded-Proto` and `X-Forwarded-For`.
4. Allow request bodies of 40 MB, for an import.

## nginx

```nginx
server {
    listen 443 ssl;
    server_name tiebreaker.example.test;

    ssl_certificate     /etc/nginx/certs/tiebreaker.crt;
    ssl_certificate_key /etc/nginx/certs/tiebreaker.key;

    # nginx allows only 1 MB by default, which refuses a long history.
    client_max_body_size 40m;

    location / {
        proxy_pass http://tiebreaker:8486;
        # $http_host keeps the port; $host drops it and saves then fail with 403.
        proxy_set_header Host              $http_host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    }
}
```

## Caddy

Caddy gets a certificate by itself, keeps `Host` and sends the forwarded headers already.

```caddy
tiebreaker.example.test {
    request_body {
        max_size 40MB
    }
    reverse_proxy tiebreaker:8486
}
```

## Tell Tiebreaker about the proxy

Set `TIEBREAKER_TRUSTED_PROXIES` to the address or network the proxy connects from, as seen by the
container. Several are separated by commas.

Without it the forwarded headers are ignored. The session cookie is then not marked `Secure`, and
everyone appears to come from the proxy's one address, so wrong passwords by one person limit
sign-in for the whole house.

Set it to the proxy only. Anyone at a trusted address can claim to be anywhere else.

## Check it

1. `https://tiebreaker.example.test/api/health` shows the version.
2. Sign in and add something. A `403` saying the request did not come from Tiebreaker means `Host`
   is not passed unchanged.
3. In the browser's developer tools, the `tiebreaker_session` cookie is marked `Secure`. If not,
   `TIEBREAKER_TRUSTED_PROXIES` does not match the proxy.
