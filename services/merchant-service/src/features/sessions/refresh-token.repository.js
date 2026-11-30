
const { pool } = require("../../database/connection") ;

const createRefreshToken = async ({
    session_id ,
    token_hash ,
    expires_at
} , client = pool ) => {

    const query = `
    INSERT INTO merchant_refresh_tokens(
        session_id ,
        token_hash ,
        expires_at
        )
    VALUES ( $1,$2,$3 )
    RETURNING 
        id ,
        session_id ,
        token_hash ,
        created_at ,
        expires_at ,
        consumed_at ,
        revoked_at ,
        replaced_by_token_id`

    const values = [ session_id , token_hash , expires_at ] ;

    const result = await client.query( query , values ) ;

    return result.rows[0] || null ;
}


const findRefreshTokenByHash = async ({
    token_hash
} , client = pool ) => {

    const query = `
    SELECT id ,
        session_id ,
        token_hash ,
        created_at ,
        expires_at ,
        consumed_at ,
        revoked_at ,
        replaced_by_token_id
    FROM merchant_refresh_tokens
    WHERE token_hash = $1` ;

    const values = [ token_hash ] ;

    const result = await client.query( query , values ) ;

    return result.rows[0] || null ;
}


const findRefreshTokenForUpdate = async ({
    token_hash
} , client = pool ) => {

    const query = `
    SELECT id ,
        session_id ,
        token_hash ,
        created_at ,
        expires_at ,
        consumed_at ,
        revoked_at ,
        replaced_by_token_id
    FROM merchant_refresh_tokens
    WHERE token_hash = $1
    FOR UPDATE` ;   

    const values = [ token_hash ] ;

    const result = await client.query( query , values ) ;

    return result.rows[0] || null ;
}


const consumeRefreshToken = async ({
    tokenId ,
    replacementTokenId
} , client = pool ) => {

    const query = `
    UPDATE merchant_refresh_tokens
    SET consumed_at = NOW() ,
        replaced_by_token_id = $2
    WHERE id = $1
    AND consumed_at IS NULL
    AND revoked_at IS NULL
    RETURNING 
        id ,
        session_id ,
        token_hash ,
        created_at ,
        expires_at ,
        consumed_at ,
        revoked_at ,
        replaced_by_token_id`
    
    const values = [ tokenId , replacementTokenId ] ;

    const result = await client.query( query , values ) ;

    return result.rows[0] || null ;
}


const revokeRefreshToken = async ({
    tokenId
} , client = pool ) => {

    const query = `
    UPDATE merchant_refresh_tokens
    SET revoked_at = NOW()
    WHERE revoked_at IS NULL
    AND id = $1
    RETURNING 
        id ,
        session_id ,
        token_hash ,
        created_at ,
        expires_at ,
        consumed_at ,
        revoked_at ,
        replaced_by_token_id`

    const values = [ tokenId ] ;

    const result = await client.query( query , values ) ;

    return result.rows[0] || null ;
}


const revokeAllRefreshTokensForSession = async ({
    sessionId
} , client = pool ) => {

    const query = `
    UPDATE merchant_refresh_tokens
    SET revoked_at = NOW()
    WHERE session_id = $1
    AND revoked_at IS NULL
    RETURNING 
        id ,
        session_id ,
        token_hash ,
        created_at ,
        expires_at ,
        consumed_at ,
        revoked_at ,
        replaced_by_token_id`

    const values = [ sessionId ] ;

    const result = await client.query( query , values ) ;

    return result.rows ;
}


module.exports = {
    createRefreshToken ,
    findRefreshTokenByHash ,
    findRefreshTokenForUpdate ,
    consumeRefreshToken ,
    revokeRefreshToken ,
    revokeAllRefreshTokensForSession
}
