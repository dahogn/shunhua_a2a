CREATE TABLE "MailSettings" (
    "id" TEXT NOT NULL DEFAULT 'platform',
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL,
    "secure" BOOLEAN NOT NULL,
    "username" TEXT NOT NULL,
    "passwordCipher" TEXT,
    "senderEmail" TEXT NOT NULL,
    "senderName" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    CONSTRAINT "MailSettings_pkey" PRIMARY KEY ("id")
);
