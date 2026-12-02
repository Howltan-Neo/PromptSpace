import unittest
from unittest.mock import patch

from server import fetch_public, robots_allowed, target


class NetworkPolicy(unittest.TestCase):
    def test_only_configured_https_hosts(self):
        allowed = {"docs.example.org"}
        self.assertEqual(target("https://docs.example.org/guide", allowed).hostname, "docs.example.org")
        for url in (
            "http://docs.example.org/guide", "https://docs.example.org:8080/",
            "https://user@docs.example.org/", "https://localhost/",
            "https://docs.example.org.evil.example/", "file:///etc/passwd",
        ):
            with self.subTest(url=url), self.assertRaises(ValueError):
                target(url, allowed)

    def test_private_or_mixed_dns_never_connects(self):
        for address in ("127.0.0.1", "169.254.169.254", "192.168.2.1", "198.18.0.23", "::1", "ff02::1"):
            answers = [(0, 0, 0, "", ("1.1.1.1", 443)), (0, 0, 0, "", (address, 443))]
            with self.subTest(address=address), patch("server.socket.getaddrinfo", return_value=answers):
                with patch("server.urllib3.HTTPSConnectionPool") as connection:
                    with self.assertRaises(ValueError):
                        fetch_public("https://docs.example.org/", {"docs.example.org"}, 4096)
                    connection.assert_not_called()

    def test_robots_rules_fail_closed_when_unavailable(self):
        endpoint = "https://docs.example.org"
        with patch("server.fetch_public", return_value=(200, {}, b"User-agent: *\nDisallow: /private")):
            self.assertFalse(robots_allowed(endpoint, endpoint + "/private", "docs.example.org"))
        with patch("server.fetch_public", return_value=(403, {}, b"")):
            self.assertFalse(robots_allowed(endpoint, endpoint + "/public", "docs.example.org"))


if __name__ == "__main__":
    unittest.main()
