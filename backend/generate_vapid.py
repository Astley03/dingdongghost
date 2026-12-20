"""Create an environment file locally using the installed cryptography library."""
import argparse
import base64
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec


def base64url(value):
    return base64.urlsafe_b64encode(value).decode("ascii").rstrip("=")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("destination",type=Path)
    parser.add_argument("--subject",required=True,help="mailto: address or an HTTPS contact URL")
    parser.add_argument("--format",choices=("python","edge"),default="python",
        help="Python Worker uses PKCS#8. Supabase Edge uses the raw 32-byte private key.")
    args = parser.parse_args()
    if not args.destination.name.startswith(".env.") or not args.subject.startswith(("mailto:","https://")) or any(ch.isspace() for ch in args.subject):
        parser.error("use a .env.* filename and a valid VAPID subject")
    key = ec.generate_private_key(ec.SECP256R1())
    public = key.public_key().public_bytes(serialization.Encoding.X962,serialization.PublicFormat.UncompressedPoint)
    if args.format == "edge":
        private = key.private_numbers().private_value.to_bytes(32,"big")
    else:
        private = key.private_bytes(serialization.Encoding.DER,serialization.PrivateFormat.PKCS8,serialization.NoEncryption())
    with args.destination.open("x",encoding="utf-8") as target:
        target.write(f"VAPID_PUBLIC_KEY={base64url(public)}\nVAPID_PRIVATE_KEY={base64url(private)}\nVAPID_SUBJECT={args.subject}\n")
