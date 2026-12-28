-- A request must match an approved company even when the test only checks the stored load.
START TRANSACTION;
INSERT INTO users (name, email, social_provider, social_id, role, status, created_date, updated_at)
VALUES ('서울이사', 'screen-partner@example.org', 'KAKAO', 'screen-partner', 'PARTNER', 'ACTIVE', NOW(), NOW())
ON DUPLICATE KEY UPDATE user_id = LAST_INSERT_ID(user_id);
SET @customer_partner_id = LAST_INSERT_ID();

INSERT INTO partner_profiles (
    user_id, company_name, representative_name, business_registration_number, business_address,
    contact_phone, approval_status, one_ton_truck_count, two_point_five_ton_truck_count,
    five_ton_truck_count, created_date, updated_at
)
VALUES (@customer_partner_id, '서울이사', '테스트', '000-00-00000', '서울 출발로 2',
        '02-0000-0000', 'APPROVED', 3, 3, 3, NOW(), NOW())
ON DUPLICATE KEY UPDATE partner_profile_id = LAST_INSERT_ID(partner_profile_id);
SET @profile_id = LAST_INSERT_ID();

INSERT INTO partner_moving_scales (partner_profile_id, moving_scale)
VALUES (@profile_id, 'SMALL'), (@profile_id, 'FAMILY')
ON DUPLICATE KEY UPDATE moving_scale = moving_scale;
INSERT INTO partner_service_regions (partner_profile_id, region)
VALUES (@profile_id, 'SEOUL')
ON DUPLICATE KEY UPDATE region = region;
INSERT INTO partner_available_days (partner_profile_id, day_of_week)
VALUES (@profile_id, 'MONDAY'), (@profile_id, 'TUESDAY'), (@profile_id, 'WEDNESDAY'),
       (@profile_id, 'THURSDAY'), (@profile_id, 'FRIDAY'), (@profile_id, 'SATURDAY'), (@profile_id, 'SUNDAY')
ON DUPLICATE KEY UPDATE day_of_week = day_of_week;
COMMIT;
