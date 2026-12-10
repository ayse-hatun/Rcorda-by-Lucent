# Deploying Recorda on AWS Free Tier

This guide deploys the full Recorda stack (Next.js frontend, FastAPI backend, Alembic migrations, OCR/extraction/reconciliation engine, and Caddy reverse proxy) within **AWS Free Tier** limits.

## Free Tier Architecture

| Component | AWS Free Tier Service | Free Tier Allowance (12 months) | Notes |
|---|---|---|---|
| **Compute** | **EC2** (`t2.micro` or `t3.micro`, Ubuntu 24.04 LTS, 30 GB gp3 EBS) | 750 hrs/month + 30 GB EBS | Runs `caddy`, `web`, and `api` containers. `ec2-setup.sh` adds a 2 GB swapfile so 1 GB RAM never OOMs during builds/OCR. |
| **Database** | **Amazon RDS PostgreSQL** (`db.t3.micro` or `db.t4g.micro`, 20 GB gp2) | 750 hrs/month + 20 GB storage | Offloads DB RAM from EC2. (Or use Supabase Free Tier / `--profile local-db`.) |
| **Object Storage** | **Amazon S3** | 5 GB Standard, 20k GET, 2k PUT | Natively used via `STORAGE_BACKEND=s3` in `apps/api/storage.py`. |
| **Cache & Queue** | In-process (`BACKGROUND_TASK_MODE=inline`) | \$0 | Avoids Redis + worker RAM overhead on `t2.micro`/`t3.micro`. |
| **HTTPS / Proxy** | **Caddy 2** (`caddy:2-alpine`) | \$0 | Serves HTTP on `:80` by default, or automatic Let's Encrypt HTTPS when `DOMAIN` is set. |

> **Cost Guardrail:** Avoid creating an Application Load Balancer (ALB) or NAT Gateway—both are **not** Free Tier and cost ~\$18–\$32/month. Put EC2 and RDS in the default VPC with security groups restricting access.

---

## 1. Create an S3 Bucket (Free Tier)

1. Open **AWS Console → S3 → Create bucket**.
2. Choose a globally unique bucket name (e.g. `recorda-docs-prod-12345`) and region (e.g. `us-east-1`).
3. Keep **Block all public access** enabled.
4. Recommended: attach an **IAM Role** to your EC2 instance with `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket` on that bucket (so you don't need static `S3_ACCESS_KEY` / `S3_SECRET_KEY` in `.env.aws`).

---

## 2. Create an RDS PostgreSQL Database (Free Tier)

1. Open **AWS Console → RDS → Create database**.
2. Select **PostgreSQL** and choose the **Free tier** template (`db.t3.micro` or `db.t4g.micro`, 20 GB storage).
3. Set DB instance identifier (e.g. `recorda-db`), master username (`postgres`), and a strong password.
4. Under **Additional configuration → Initial database name**, enter `recorda_db`.
5. Keep **Public access: No** (EC2 in the same VPC will connect over the private RDS endpoint).
6. After creation, edit the RDS **VPC Security Group** inbound rules to allow **PostgreSQL (TCP 5432)** from your EC2 instance's Security Group.

*(Alternative: use `--profile local-db` on EC2 to run Postgres in Docker instead of RDS.)*

---

## 3. Launch an EC2 Instance (Free Tier)

1. Open **AWS Console → EC2 → Launch instance**.
2. Name: `recorda-prod`.
3. AMI: **Ubuntu Server 24.04 LTS** (or Amazon Linux 2023).
4. Instance type: **`t2.micro`** or **`t3.micro`** (Free tier eligible).
5. Key pair: select or create an `.pem` key pair for SSH.
6. Network / Security Group inbound rules:
   - **SSH (22)** from **My IP**
   - **HTTP (80)** from **Anywhere (`0.0.0.0/0`)**
   - **HTTPS (443)** from **Anywhere (`0.0.0.0/0`)**
7. Configure storage: **30 GB `gp3`** (within the 30 GB Free Tier EBS limit).
8. *(Optional)* Under **Advanced details → IAM instance profile**, attach the S3 IAM role from Step 1.

---

## 4. Bootstrap EC2 & Deploy Recorda

SSH into your EC2 instance:

```bash
ssh -i /path/to/key.pem ubuntu@<EC2_PUBLIC_IP>
```

Clone the repository and run the one-time setup script (adds 2 GB swap + installs Docker):

```bash
git clone <YOUR_REPO_URL> Recorda
cd Recorda
sudo bash deploy/aws/ec2-setup.sh
newgrp docker
```

Create and edit `.env.aws`:

```bash
cp .env.aws.example .env.aws
nano .env.aws
```

Generate a `JWT_SECRET` with:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(48))"
```

Fill in at minimum:
- `DATABASE_URL` (your RDS endpoint or Supabase URI)
- `JWT_SECRET`
- `ADMIN_EMAIL` and `ADMIN_PASSWORD`
- `S3_BUCKET` and `S3_REGION` (and `S3_ACCESS_KEY` / `S3_SECRET_KEY` if not using an IAM Role)
- `CORS_ALLOWED_ORIGINS` (e.g. `http://<EC2_PUBLIC_IP>` or `https://app.yourdomain.com`)
- `DOMAIN` (leave `:80` for IP-only access, or set `app.yourdomain.com` for automatic HTTPS)

Deploy:

```bash
bash deploy/aws/deploy.sh
```

On startup, `recorda-api` automatically runs `alembic upgrade head`, bootstraps the initial admin user if the `users` table is empty, and exposes the app via Caddy on port `80` (or `443` if `DOMAIN` is configured):

- Landing page: `http://<EC2_PUBLIC_IP>/`
- Dashboard: `http://<EC2_PUBLIC_IP>/app`
- Login: `http://<EC2_PUBLIC_IP>/login`

---

## Optional Self-Hosted Profiles

If you want PostgreSQL and/or Redis running inside Docker on the EC2 instance instead of RDS/inline mode:

```bash
# Self-hosted Postgres on EC2
bash deploy/aws/deploy.sh --profile local-db

# Self-hosted Postgres + Redis + background worker
bash deploy/aws/deploy.sh --profile local-db --profile redis
```

---

## Useful Operations

```bash
# View logs
docker compose -f docker-compose.aws.yml logs -f api web caddy

# Restart after editing .env.aws
docker compose -f docker-compose.aws.yml up -d

# Pull latest code and redeploy
git pull && bash deploy/aws/deploy.sh
```
