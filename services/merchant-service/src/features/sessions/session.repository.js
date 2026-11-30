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
    ]

    const result = await client.query( query , values ) ;

    return result.rows[0] || null ;
}

module.exports = {
    createSession
}