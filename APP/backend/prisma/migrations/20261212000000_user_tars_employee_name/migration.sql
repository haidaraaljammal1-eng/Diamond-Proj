-- Employee name as registered on the TARS portal, used to pre-fill the
-- CREATE_RENTAL wizard's employee field at Car-Out time. Null => staff pick.
ALTER TABLE "users" ADD COLUMN "tarsEmployeeName" TEXT;
