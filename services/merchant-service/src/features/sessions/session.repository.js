
const { pool } = require("../../database/connection") ;

const createSession = async ({
    merchant_id ,
    absolute_expires_at ,
    ip_address ,
    user_agent
} , client = pool ) => {

    const query = `
    INSERT INTO merchant_sessions (
        merchant_id ,
        absolute_expires_at ,
        ip_address ,
        user_agent
        )
    VALUES ( $1,$2,$3,$4 )
    RETURNING id ,
        merchant_id ,
        created_at ,
        last_seen_at ,
        absolute_expires_at ,
        revoked_at ,
        ip_address ,
        user_agent` ;

    const values = [ 
        merchant_id ,
        absolute_expires_at ,
        ip_address ,
        user_agent
    ] ;

    const result = await client.query( query , values ) ;

    return result.rows[0] || null ;
}

const findSessionById = async ({
    sessionId
} , client = pool ) => {

    const query = `
    SELECT
    id,
    merchant_id,
    created_at,
    last_seen_at,
    absolute_expires_at,
    revoked_at
    FROM merchant_sessions
    WHERE id = $1
    LIMIT 1;` ;

    const values = [ sessionId ] ;

    const result = await client.query( query , values ) ;

    return result.rows[0] || null ;
}


const findSessionForUpdate = async ({
    sessionId
} , client = pool ) => {

    const query = `
    SELECT id ,
        merchant_id ,
        created_at ,
        last_seen_at ,
        absolute_expires_at ,
        revoked_at ,
        ip_address ,
        user_agent
    FROM merchant_sessions
    WHERE id = $1
    FOR UPDATE` ;

    const values = [ sessionId ] ;

    const result = await client.query( query , values ) ;

    return result.rows[0] || null ;
}


const revokeSession = async ({
    sessionId
} , client = pool ) => {

    const query = `
    UPDATE merchant_sessions
    SET revoked_at = NOW()
    WHERE id = $1
    AND revoked_at IS NULL
    RETURNING id ,
        merchant_id ,
        created_at ,
        last_seen_at ,
        absolute_expires_at ,
        revoked_at ,
        ip_address ,
        user_agent` ;

    const values = [ sessionId ] ;

    const result = await client.query( query , values ) ;

    return result.rows[0] || null ;
}


const revokeAllMerchantSessions = async ({
    merchantId
} , client = pool ) => {

    const query = `
    UPDATE merchant_sessions
    SET revoked_at = NOW()
    WHERE merchant_id = $1
    AND revoked_at IS NULL
    RETURNING id ,
        merchant_id ,
        created_at ,
        last_seen_at ,
        absolute_expires_at ,
        revoked_at ,
        ip_address ,
        user_agent` ;

    const values = [ merchantId ] ;

    const result = await client.query( query , values ) ;

    return result.rows ;
}


module.exports = {
    createSession ,
    findSessionForUpdate ,
    revokeSession ,
    revokeAllMerchantSessions ,
    findSessionById
}
